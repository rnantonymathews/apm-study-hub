// Gemini 4 Live (models/gemini-4-live) Teacher-Student Interactive Voice & Text Engine

const GEMINI_LIVE_MODEL = 'models/gemini-4-live';
const WS_BASE = 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta';

function uint8ToBase64(u8) {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < u8.length; i += chunk) {
    bin += String.fromCharCode.apply(null, u8.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function base64ToInt16(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return new Int16Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 2));
}

export class GeminiLiveTutor {
  constructor(aiEngine, callbacks = {}) {
    this.ai = aiEngine;
    this.cb = callbacks;

    this.ws = null;
    this.state = 'idle'; // 'idle' | 'connecting' | 'ready' | 'error'
    this.micMuted = false;
    this.micAvailable = false;
    this.thinkingLevel = 'MINIMAL';
    this.voiceName = 'Kore';

    // Audio playback (24kHz PCM)
    this.playCtx = null;
    this.nextPlayTime = 0;
    this.activeSources = new Set();

    // Mic capture (16kHz PCM)
    this.micCtx = null;
    this.micStream = null;
    this.micSource = null;
    this.workletNode = null;
    this.fallbackProc = null;

    this.isTutorSpeaking = false;
    this._speakIdleTimer = null;
    this._currentTutorText = '';
    this._currentStudentText = '';
  }

  _emitState(state, detail = '') {
    this.state = state;
    this.cb.onStateChange?.(state, detail);
  }

  _ensurePlayContext() {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    if (!this.playCtx) {
      this.playCtx = new AudioCtx({ sampleRate: 24000 });
    }
    if (this.playCtx.state === 'suspended') {
      this.playCtx.resume().catch(() => {});
    }
    return this.playCtx;
  }

  async start({ systemInstruction, voiceName = 'Kore', thinkingLevel = 'MINIMAL', starterPrompt = '' }) {
    await this.stop();
    this.voiceName = voiceName;
    this.thinkingLevel = thinkingLevel;
    this._currentTutorText = '';
    this._currentStudentText = '';

    this._ensurePlayContext();
    this._emitState('connecting', 'Connecting to Gemini 4 Live...');

    let wsUrl = '';
    const userKey = this.ai._getGeminiTtsKey();
    if (userKey) {
      wsUrl = `${WS_BASE}.GenerativeService.BidiGenerateContent?key=${encodeURIComponent(userKey)}`;
    } else if (this.ai.serverStatus?.serverOnline && this.ai.serverStatus?.hasServerGeminiKey) {
      const resp = await fetch('./api/ai/live-token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const json = await resp.json();
      if (!resp.ok || !json?.token) {
        throw new Error(json?.error || 'Could not obtain Gemini Live session token.');
      }
      wsUrl = `${WS_BASE}.GenerativeService.BidiGenerateContentConstrained?access_token=${encodeURIComponent(json.token)}`;
    } else {
      throw new Error('No Gemini API key found. Add your Gemini API key in Settings (⚙) or local .env.');
    }

    // Request microphone in parallel (gracefully fall back to text-only if denied/unavailable)
    const micPromise = this._initMicrophone().catch((err) => {
      this.micAvailable = false;
      this.cb.onMicStatus?.(false, err?.message || 'Microphone unavailable');
      return false;
    });

    await new Promise((resolve, reject) => {
      let settled = false;
      const ws = new WebSocket(wsUrl);
      this.ws = ws;

      ws.onopen = () => {
        const generationConfig = {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: this.voiceName },
            },
          },
        };
        if (this.thinkingLevel && this.thinkingLevel !== 'OMIT') {
          generationConfig.thinkingConfig = { thinkingLevel: this.thinkingLevel };
        }

        ws.send(
          JSON.stringify({
            setup: {
              model: GEMINI_LIVE_MODEL,
              generationConfig,
              inputAudioTranscription: {},
              outputAudioTranscription: {},
              systemInstruction: {
                parts: [{ text: systemInstruction }],
              },
            },
          })
        );
      };

      ws.onmessage = async (event) => {
        try {
          const raw = typeof event.data === 'string' ? event.data : await event.data.text();
          const msg = JSON.parse(raw);

          if (msg.setupComplete && !settled) {
            settled = true;
            await micPromise;
            this._emitState(
              'ready',
              this.micAvailable
                ? 'Live · Speak or type anytime'
                : 'Live (Mic off/unavailable) · Listening & Text active'
            );
            if (starterPrompt) {
              this.sendTextTurn(starterPrompt, { echoInTranscript: false });
            }
            resolve();
            return;
          }

          this._handleServerMessage(msg);
        } catch (err) {
          console.warn('Gemini Live message parse error:', err);
        }
      };

      ws.onerror = () => {
        if (!settled) {
          settled = true;
          reject(new Error('WebSocket connection error with Gemini 4 Live.'));
        } else {
          this._emitState('error', 'Live connection error.');
        }
      };

      ws.onclose = (ev) => {
        const reason = ev.reason ? `: ${ev.reason}` : '';
        if (!settled) {
          settled = true;
          reject(new Error(`Live session closed (${ev.code}${reason})`));
        } else if (this.ws === ws) {
          this._teardownAudio();
          this._emitState('idle', ev.code === 1000 ? 'Session ended' : `Disconnected (${ev.code}${reason})`);
        }
      };
    });
  }

  _handleServerMessage(msg) {
    const sc = msg?.serverContent;
    if (!sc) return;

    if (sc.interrupted) {
      this._flushPlayback();
      this._finalizeTutorTranscript();
    }

    if (sc.inputTranscription?.text) {
      this._currentStudentText += sc.inputTranscription.text;
      this.cb.onTranscriptChunk?.('student', this._currentStudentText, false);
    }

    if (sc.outputTranscription?.text) {
      this._finalizeStudentTranscript();
      this._currentTutorText += sc.outputTranscription.text;
      this.cb.onTranscriptChunk?.('tutor', this._currentTutorText, false);
    }

    const parts = sc.modelTurn?.parts || [];
    for (const p of parts) {
      if (p?.inlineData?.data && /pcm|audio/i.test(p.inlineData.mimeType || 'audio/pcm')) {
        const rateMatch = /rate=(\d+)/i.exec(p.inlineData.mimeType || '');
        const rate = rateMatch ? Number(rateMatch[1]) : 24000;
        this._queuePcmAudio(p.inlineData.data, rate);
      } else if (p?.text && !p.thought) {
        if (!this._currentTutorText) {
          this._currentTutorText = p.text;
          this.cb.onTranscriptChunk?.('tutor', this._currentTutorText, false);
        }
      }
    }

    if (sc.turnComplete) {
      this._finalizeStudentTranscript();
      this._finalizeTutorTranscript();
      this.cb.onTurnComplete?.();
    }
  }

  _finalizeStudentTranscript() {
    const text = this._currentStudentText.trim();
    if (text) {
      this.cb.onTranscriptChunk?.('student', text, true);
    }
    this._currentStudentText = '';
  }

  _finalizeTutorTranscript() {
    const text = this._currentTutorText.trim();
    if (text) {
      this.cb.onTranscriptChunk?.('tutor', text, true);
    }
    this._currentTutorText = '';
  }

  _queuePcmAudio(base64, sampleRate = 24000) {
    const ctx = this._ensurePlayContext();
    if (!ctx) return;
    const int16 = base64ToInt16(base64);
    if (!int16.length) return;

    const floatBuf = new Float32Array(int16.length);
    for (let i = 0; i < int16.length; i++) {
      floatBuf[i] = int16[i] / 32768;
    }

    const audioBuffer = ctx.createBuffer(1, floatBuf.length, sampleRate);
    audioBuffer.copyToChannel(floatBuf, 0);

    const src = ctx.createBufferSource();
    src.buffer = audioBuffer;
    src.connect(ctx.destination);

    const now = ctx.currentTime;
    const startAt = Math.max(now + 0.02, this.nextPlayTime);
    this.nextPlayTime = startAt + audioBuffer.duration;

    this.activeSources.add(src);
    this._setTutorSpeaking(true);
    src.onended = () => {
      this.activeSources.delete(src);
      if (this.activeSources.size === 0) {
        this._setTutorSpeaking(false);
      }
    };
    src.start(startAt);
  }

  _setTutorSpeaking(speaking) {
    if (this._speakIdleTimer) {
      clearTimeout(this._speakIdleTimer);
      this._speakIdleTimer = null;
    }
    if (speaking) {
      if (!this.isTutorSpeaking) {
        this.isTutorSpeaking = true;
        this.cb.onSpeakingChange?.(true);
      }
    } else {
      this._speakIdleTimer = setTimeout(() => {
        this.isTutorSpeaking = false;
        this.cb.onSpeakingChange?.(false);
      }, 220);
    }
  }

  _flushPlayback() {
    for (const src of this.activeSources) {
      try {
        src.stop();
      } catch {}
    }
    this.activeSources.clear();
    if (this.playCtx) {
      this.nextPlayTime = this.playCtx.currentTime;
    } else {
      this.nextPlayTime = 0;
    }
    this._setTutorSpeaking(false);
  }

  async _initMicrophone() {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('Microphone requires HTTPS or localhost.');
    }
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
    this.micStream = stream;

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    this.micCtx = new AudioCtx();
    if (this.micCtx.state === 'suspended') {
      await this.micCtx.resume().catch(() => {});
    }
    this.micSource = this.micCtx.createMediaStreamSource(stream);

    if (this.micCtx.audioWorklet) {
      await this.micCtx.audioWorklet.addModule('./hub/live-pcm-worklet.js');
      const node = new AudioWorkletNode(this.micCtx, 'live-pcm-processor');
      node.port.onmessage = (e) => {
        if (e.data?.type === 'level') {
          if (!this.micMuted) this.cb.onMicLevel?.(e.data.rms);
          return;
        }
        if (e.data?.type === 'pcm' && !this.micMuted) {
          this._sendPcmBuffer(e.data.buffer);
        }
      };
      this.micSource.connect(node);
      // Keep audio graph alive without audible echo
      const silentGain = this.micCtx.createGain();
      silentGain.gain.value = 0;
      node.connect(silentGain);
      silentGain.connect(this.micCtx.destination);
      this.workletNode = node;
    } else {
      const proc = this.micCtx.createScriptProcessor(2048, 1, 1);
      const inRate = this.micCtx.sampleRate || 48000;
      proc.onaudioprocess = (ev) => {
        if (this.micMuted) return;
        const input = ev.inputBuffer.getChannelData(0);
        const ratio = inRate / 16000;
        const outLen = Math.floor(input.length / ratio);
        const pcm = new Int16Array(outLen);
        for (let i = 0; i < outLen; i++) {
          const s = Math.max(-1, Math.min(1, input[Math.floor(i * ratio)] || 0));
          pcm[i] = s < 0 ? s * 32768 : s * 32767;
        }
        this._sendPcmBuffer(pcm.buffer);
      };
      this.micSource.connect(proc);
      const silentGain = this.micCtx.createGain();
      silentGain.gain.value = 0;
      proc.connect(silentGain);
      silentGain.connect(this.micCtx.destination);
      this.fallbackProc = proc;
    }

    this.micAvailable = true;
    this.cb.onMicStatus?.(true, 'Microphone live');
  }

  _sendPcmBuffer(arrayBuffer) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    const b64 = uint8ToBase64(new Uint8Array(arrayBuffer));
    this.ws.send(
      JSON.stringify({
        realtimeInput: {
          audio: {
            mimeType: 'audio/pcm;rate=16000',
            data: b64,
          },
        },
      })
    );
  }

  setMicMuted(muted) {
    this.micMuted = Boolean(muted);
    this.cb.onMicStatus?.(this.micAvailable, this.micMuted ? 'Mic muted' : 'Microphone live');
  }

  sendTextTurn(text, { echoInTranscript = true } = {}) {
    const clean = String(text || '').trim();
    if (!clean || !this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    this._flushPlayback();
    this._finalizeTutorTranscript();
    if (echoInTranscript) {
      this.cb.onTranscriptChunk?.('student', clean, true);
    }
    this.ws.send(
      JSON.stringify({
        clientContent: {
          turns: [{ role: 'user', parts: [{ text: clean }] }],
          turnComplete: true,
        },
      })
    );
    return true;
  }

  _teardownAudio() {
    this._flushPlayback();
    if (this.workletNode) {
      try {
        this.workletNode.disconnect();
      } catch {}
      this.workletNode = null;
    }
    if (this.fallbackProc) {
      try {
        this.fallbackProc.disconnect();
      } catch {}
      this.fallbackProc = null;
    }
    if (this.micSource) {
      try {
        this.micSource.disconnect();
      } catch {}
      this.micSource = null;
    }
    if (this.micStream) {
      for (const t of this.micStream.getTracks()) t.stop();
      this.micStream = null;
    }
    if (this.micCtx) {
      this.micCtx.close().catch(() => {});
      this.micCtx = null;
    }
    this.micAvailable = false;
  }

  async stop() {
    this._teardownAudio();
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      try {
        if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
          ws.close(1000, 'User ended session');
        }
      } catch {}
    }
    this._emitState('idle', 'Session ended');
  }
}
