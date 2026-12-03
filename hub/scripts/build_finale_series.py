import base64
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import wave
import numpy as np
import pymupdf

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
CHAPTERS_PATH = os.path.join(ROOT, "hub", "data", "chapters.json")
FLOWCHARTS_PATH = os.path.join(ROOT, "hub", "data", "flowcharts.json")
FORMULAS_PATH = os.path.join(ROOT, "hub", "data", "formulas.json")
CBE_PATH = os.path.join(ROOT, "hub", "data", "cbe-cases.json")
FINALE_JSON = os.path.join(ROOT, "hub", "data", "finale-series.json")
FINALE_AUDIO_DIR = os.path.join(ROOT, "hub", "audio", "finale")
SCRATCH_ROOT = r"C:\Users\plakk\.gemini\antigravity\brain\2ff13de2-4a0c-4c32-8ec9-69a6251b3cef\scratch\finale_series"

FFMPEG_BIN = r"C:\Users\plakk\.gemini\antigravity\bin\ffmpeg.exe"
if not os.path.exists(FFMPEG_BIN):
    FFMPEG_BIN = "ffmpeg"

INTER_CHUNK_GAP_SEC = 0.35

EPISODES_BLUEPRINT = [
    {
        "ep": 1,
        "title": "The 2 AM Strategy Panic",
        "tagline": "Ch 1 & Ch 2 · Every Strategic Model from Anthony's Pyramid to McKinsey-style Fit & BCG",
        "chapters": [1, 2],
        "themeSetting": "2 AM Study HQ Coffee Table",
        "coldOpenGag": "Dan tries singing PESTEL to a pop tune while spilling coffee over Anthony's Performance Hierarchy.",
        "models": [
            "Strategic vs Operational Planning & Control",
            "Anthony / Performance Hierarchy (Mission -> Objectives -> CSFs -> KPIs)",
            "CSF 4-Way Matrix (Internal/External x Monitoring/Building)",
            "KPI Smart Traps & What Gets Measured Gets Done",
            "Benchmarking Process & 3 Types (Internal, Competitor, Process)",
            "Rational Strategic Planning (Analysis -> Choice -> Implementation)",
            "SWOT & PESTEL Analysis",
            "Porter's 5 Forces & Generic Strategies (Cost Leadership, Differentiation, Focus)",
            "Porter's Value Chain (Primary & Support Activities)",
            "Ansoff's Growth Matrix & BCG Matrix (Stars, Cash Cows, Question Marks, Dogs)",
            "Gap Analysis & Strategic Fit",
        ],
        "questionTypes": [
            "Section A Q1: Critique mission-to-CSF-to-KPI alignment in a corporate report",
            "Evaluate & critique an existing Benchmarking exercise (data comparability, type choice, behavioral traps)",
            "Section B: Strategic choice & performance implications using Ansoff Matrix, BCG Portfolio & Porter's Generic Strategies",
        ],
        "cbeIds": ["cbe-q1", "cbe-q20", "cbe-q22"],
    },
    {
        "ep": 2,
        "title": "Rolling the Dice on ESG",
        "tagline": "Ch 3 & Ch 4 · Uncertainty Rules, Mendelow, Cyert & March, <IR>, GRI & US EPA Environmental Costs",
        "chapters": [3, 4],
        "themeSetting": "Study HQ Casino & Green Audit Desk",
        "coldOpenGag": "Dan flips a coin between Maximax and Minimax Regret while Denitta slaps a factory Input-Output mass balance sheet onto his mug.",
        "models": [
            "Risk vs Uncertainty & Stakeholder Risk Appetite (Seeking, Neutral, Averse)",
            "Payoff Decision Rules: Maximax, Maximin & Minimax Regret",
            "Expected Value (EV), Variance, Standard Deviation & Normal Distribution Rule",
            "Decision Trees, Value of Perfect Information (VOPI) & Sensitivity Analysis",
            "Mendelow's Stakeholder Matrix (Power vs Interest)",
            "Cyert & March Stakeholder Coalition Bargaining",
            "Triple Bottom Line (TBL: People, Planet, Profit) & Sustainable Business Models",
            "Global Reporting Initiative (GRI) & ISSB (IFRS S1/S2)",
            "Integrated Reporting (<IR>) 6 Capitals (Financial, Manufactured, Intellectual, Human, Social, Natural)",
            "Environmental Management Accounting (EMA): Input/Output, Flow Cost, Env ABC, Life-Cycle Costing",
            "US EPA 4 Environmental Cost Categories (Conventional, Potentially Hidden, Contingent, Image & Relationship)",
        ],
        "questionTypes": [
            "Calculate & recommend decisions under Maximax, Maximin, Minimax Regret & EV linking to board risk appetite",
            "Classify environmental costs using US EPA 4 categories & apply EMA Input/Output mass balance waste analysis",
            "Map conflicting stakeholders with Mendelow's Matrix & evaluate <IR> / TBL / GRI strategic trade-offs",
        ],
        "cbeIds": ["cbe-q25", "cbe-q32"],
    },
    {
        "ep": 3,
        "title": "Budgets, Matrix Rebels & The SHIP Problem",
        "tagline": "Ch 5 & Ch 6 · ZBB, ABB, Beyond Budgeting 12 Principles, Variances, McKinsey 7S, BPR & SHIP",
        "chapters": [5, 6],
        "themeSetting": "The Budgeting Tribunal & Org Chart Board",
        "coldOpenGag": "Dan submits a lazy '+5% Incremental Budget' memo and Denitta slams the Trap Siren to summon the Beyond Budgeting Tribunal.",
        "models": [
            "Incremental Budgeting & Budgetary Slack",
            "Zero-Based Budgeting (ZBB: Decision Units, Packages & Ranking)",
            "Activity-Based Budgeting (ABB), ABC Cost Drivers & Strategic vs Operational ABM",
            "Rolling Budgets vs Traditional Annual Budgets",
            "Beyond Budgeting (12 Principles: 6 Adaptive Processes + 6 Decentralised Leadership)",
            "High-Low, Linear Regression (y = a + bx), Time Series & Learning Curve (Y = aX^b)",
            "Feedback vs Feedforward Control & Flexed Budgets",
            "Planning vs Operational Variances + Material/Sales Mix & Yield Variances",
            "Organisational Structures (Functional, Divisional, Matrix, Network & Virtual)",
            "Complex Structures (Joint Ventures, Strategic Alliances, Supply Chains, Franchises)",
            "McKinsey 7S Framework & Porter's Value Chain Structure Fit",
            "Modern Services SHIP Characteristics (Simultaneity, Heterogeneity, Intangibility, Perishability)",
            "Business Process Re-engineering (BPR), Outsourcing & Offshoring Risks",
        ],
        "questionTypes": [
            "Evaluate migrating from Incremental to ZBB, ABB, Rolling Budgets or Beyond Budgeting in a changing market",
            "Calculate/interpret Planning vs Operational & Mix/Yield variances and Learning Curve impacts in scenario narrative",
            "Assess performance challenges in Complex JVs/Alliances, Service firms (SHIP), McKinsey 7S shifts & BPR proposals",
        ],
        "cbeIds": ["cbe-q50", "cbe-q2"],
    },
    {
        "ep": 4,
        "title": "Attack of the 5 Vs & Data Silos",
        "tagline": "Ch 7 · TPS/MIS/EIS/ERP, Unified Databases, Big Data 5 Vs, Analytics Levels, RFID, AI/RPA & Ethics",
        "chapters": [7],
        "themeSetting": "Server Rack Chaos Corner",
        "coldOpenGag": "Dan tries reconciling 47 conflicting CSV files from three legacy departmental databases before Study HQ's Wi-Fi catches fire.",
        "models": [
            "Information Systems Pyramid (TPS, MIS, EIS, ERP, CRM, OLAP, BI)",
            "Siloed Departmental Databases vs Single Unified Enterprise Database",
            "Cloud Computing & SaaS Adoption (Elasticity, Capex-to-Opex, Vendor Lock-In, Data Sovereignty)",
            "Big Data 5 Vs (Volume, Velocity, Variety, Veracity, Value)",
            "Structured, Semi-Structured & Unstructured Data",
            "4 Levels of Data Analytics (Descriptive, Diagnostic, Predictive, Prescriptive)",
            "Data Visualisation & Executive Dashboards",
            "Emerging Tech: RFID / IoT Sensors, AI / Machine Learning & Robotic Process Automation (RPA)",
            "Data Governance, GDPR, Cybersecurity Controls & Algorithmic Ethical Bias",
        ],
        "questionTypes": [
            "Evaluate upgrading legacy siloed MIS/spreadsheets to Cloud ERP / EIS (strategic, cost & control trade-offs)",
            "Apply Big Data 5 Vs & Predictive/Prescriptive Analytics to a scenario (Curra / Barscobe style)",
            "Critique ethical, privacy, algorithmic bias & data-quality controls over customer/AI analytics",
        ],
        "cbeIds": ["cbe-q58", "cbe-q59", "cbe-q6"],
    },
    {
        "ep": 5,
        "title": "The Psychology of Cheating Targets",
        "tagline": "Ch 8 & Ch 9 · Report Evaluation, Info Costs, Hopwood Styles, Vroom & All 7 Dysfunctional Behaviours",
        "chapters": [8, 9],
        "themeSetting": "KPI Interrogation Room",
        "coldOpenGag": "Dan hides defective stock under the desk to hit his monthly bonus KPI, setting off all seven Dysfunctional Behaviour alarms.",
        "models": [
            "Management Report Evaluation (Purpose, Audience, Information Quality & Layout)",
            "Presenting Quantitative Data (Sampling Bias, Causation vs Correlation, Tables vs Charts)",
            "Information Overload & Direct/Processing/Distraction Costs of Information",
            "Goal Congruence, Budget Bias & Optimal Target-Setting Difficulty",
            "Hopwood's 3 Management Styles (Budget-Constrained, Profit-Constrained, Non-Accounting)",
            "Vroom's Expectancy Theory (Force = Valence x Expectancy x Instrumentality)",
            "Maslow's Hierarchy & Herzberg Motivation-Hygiene Links",
            "All 7 Dysfunctional Behaviours (Tunnel Vision, Sub-optimisation, Myopia, Measure Fixation, Misrepresentation, Gaming, Ossification)",
            "Reward Schemes (Fixed vs PRP, Bonus Banks, Executive Share Options / ESOPs, EVA-linked Rewards)",
        ],
        "questionTypes": [
            "Mandatory 50-mark Q1 Staple: Evaluate an existing Board Performance Report (Purpose, Audience, Layout & KPI gaps)",
            "Critique a toxic managerial bonus / target scheme using Hopwood's styles & Vroom's Expectancy Theory",
            "Spot & name exact Dysfunctional Behaviours in case exhibits (Gaming vs Measure Fixation vs Tunnel Vision vs Myopia)",
        ],
        "cbeIds": ["cbe-q1", "cbe-q4", "cbe-q5", "cbe-q19", "cbe-q56"],
    },
    {
        "ep": 6,
        "title": "EBITDA & The Excel =NPV() Trap",
        "tagline": "Ch 10 · Value-Based Management, ROCE Pyramid, Investor Ratios, Working Capital, Op Gearing & MIRR",
        "chapters": [10],
        "themeSetting": "The Finance Desk & Valuation War Room",
        "coldOpenGag": "Dan celebrates skyrocketing ROCE until Denitta reveals he hasn't bought a single new machine since 1998.",
        "models": [
            "Value-Based Management (VBM) & Profit vs Cash Flow Tension",
            "EBITDA & Cash Conversion Analysis",
            "ROCE Pyramid (ROCE = Operating Margin x Asset Turnover) & ROE",
            "Investor & Stock Market Ratios (EPS, DPS, Dividend Yield, Dividend Cover, P/E Ratio, Earnings Yield, TSR)",
            "Liquidity & Working Capital Cash Cycle (Current, Quick/Acid Test, Inventory/RM/WIP/FG/Receivables/Payables Days)",
            "Financial Gearing (D/E, D/(D+E), Interest Cover) vs Operational Gearing (Contribution / PBIT)",
            "Project Appraisal: NPV, IRR Reinvestment Flaw, MIRR, Annuity/Perpetuity Factors & Sensitivity Margin",
            "The Classic ACCA CBE Excel =NPV() Period-Zero Trap (=NPV(r, C1:Cn) + C0)",
        ],
        "questionTypes": [
            "Assess overall financial performance & position across Profitability, Liquidity, Gearing & Investor value",
            "Diagnose Operational Gearing risk in high fixed-cost tech/service expansion scenarios",
            "Spot & fix flawed capital appraisal (NPV/IRR conflicts, inflation, working capital recovery, Excel =NPV() trap)",
        ],
        "cbeIds": ["cbe-q4", "cbe-q7"],
    },
    {
        "ep": 7,
        "title": "EVA®, NOPAT & The Divisional Civil War",
        "tagline": "Ch 11 · Controllable Profit, ROI vs RI vs Full EVA® Adjustments, MVA & International Transfer Pricing",
        "chapters": [11],
        "themeSetting": "Customs Border Between Division A & Division B",
        "coldOpenGag": "Division A builds a cardboard tollbooth in Study HQ refusing internal components unless paid external luxury prices.",
        "models": [
            "Responsibility Accounting Centres (Cost, Revenue, Profit, Investment)",
            "Controllable Profit vs Traceable Profit (Head Office Cost Allocation Trap)",
            "ROI (Short-termism & Depreciating Asset Age Distortion) vs Residual Income (RI) (Imputed Interest & Size Bias)",
            "Economic Value Added (EVA® = NOPAT - Adjusted Capital Employed x WACC)",
            "All EVA® NOPAT & Capital Adjustments (R&D/Marketing/Training capitalised, Econ Depn vs Acct Depn, Non-cash Provisions, Goodwill Add-back, Operating Leases, Cash Tax Paid)",
            "WACC & Post-Tax Cost of Debt Kd(1-T) + Market Value Added (MVA)",
            "Transfer Pricing Bounds (Min TP = Marginal Cost + Opportunity Cost; Max TP = External Market - Avoidable Selling Costs)",
            "Transfer Pricing Mechanisms (Market, Full/Marginal Cost, Negotiated, Dual-Rate, Two-Part Tariff & Multinational Tax/Tariff Arbitrage)",
        ],
        "questionTypes": [
            "Compute EVA® cleanly from management accounts with full adjustment justifications & critique existing bonus links",
            "Compare Divisional vs Managerial performance (Controllable vs Traceable profit) & ROI vs RI rejection conflicts",
            "Resolve multi-division Transfer Pricing disputes with spare vs full capacity, external market caps & tax effects",
        ],
        "cbeIds": ["cbe-q7", "cbe-q50"],
    },
    {
        "ep": 8,
        "title": "The 3 E's & Public Sector Madness",
        "tagline": "Ch 12 · Not-for-Profit Constraints, Value for Money (Economy, Efficiency, Effectiveness) & League Tables",
        "chapters": [12],
        "themeSetting": "Town Hall & Charity Boardroom",
        "coldOpenGag": "Dan writes 'Profit Margin +40%' on a charity hospital's scorecard and immediately triggers Denitta's NFPO Trap Siren.",
        "models": [
            "NFPO & Public Sector Characteristics (Multiple Conflicting Stakeholders, Non-Quantifiable Outcomes, Cash-Limited Budgets, Political Oversight)",
            "Value for Money (VFM) Framework: Economy (Input Cost Quality), Efficiency (Input-to-Output Productivity), Effectiveness (Strategic Outcome Delivery)",
            "3 E's Conflict Analysis (Cheaper inputs ruining effectiveness vs excessive cost inflating inputs)",
            "Mendelow Stakeholder Power/Interest Application in Public Agencies & Charities",
            "Public Sector League Tables & Government Targets (Gaming, Cream-Skimming, Tunnel Vision, Morale Collapse, Demographic Bias)",
        ],
        "questionTypes": [
            "Evaluate an NFPO/Public Body using VFM (strictly separating Economy, Efficiency & Effectiveness with distinct KPIs!)",
            "Critique published League Tables for hospitals/schools/councils & propose fairer contextual adjustments",
            "Balance donor/taxpayer Economy demands vs beneficiary Effectiveness under capped funding",
        ],
        "cbeIds": ["cbe-q18", "cbe-q21"],
    },
    {
        "ep": 9,
        "title": "The Famous Trio: BSC, Building Blocks & Pyramid",
        "tagline": "Ch 13 · Balanced Scorecard, Fitzgerald & Moon Building Block Model, Lynch & Cross Pyramid & NPS",
        "chapters": [13],
        "themeSetting": "Multi-Dimensional Blueprint Lab",
        "coldOpenGag": "Dan stacks three different performance diagrams upside down and accuses Kaplan, Fitzgerald, and Lynch of copying each other's homework.",
        "models": [
            "Drawbacks of Pure Financial Reporting & Balancing Financial with NFPIs",
            "Challenges of Qualitative & Subjective NFPI Data",
            "Key Operational NFPIs (Net Promoter Score [NPS], Rejection Rate, Absenteeism, Productivity, Customer Retention)",
            "Kaplan & Norton Balanced Scorecard (4 Perspectives: Financial, Customer, Internal Business Process, Innovation & Learning)",
            "Fitzgerald & Moon Building Block Model (Services!: 6 Dimensions [Results: Competitiveness, Financial | Determinants: Quality, Flexibility, Resource Utilisation, Innovation], 3 Standards [Ownership, Achievability, Equity], 3 Rewards [Clarity, Motivation, Controllability])",
            "Lynch & Cross Performance Pyramid (Corporate Vision -> Business Units -> Operating Systems -> Work Centres; External Effectiveness vs Internal Efficiency)",
        ],
        "questionTypes": [
            "Critique an inadequate Consultant/Director Balanced Scorecard & redesign missing perspective goals/KPIs (Neaty / JMR style)",
            "Evaluate a service business using ALL THREE pillars of Fitzgerald & Moon (Dimensions + Standards + Rewards!)",
            "Audit strategic cascade vs day-to-day operational waste/delivery/cycle metrics using Lynch & Cross Performance Pyramid (Borralan style)",
        ],
        "cbeIds": ["cbe-q3", "cbe-q21", "cbe-q56", "cbe-q58"],
    },
    {
        "ep": 10,
        "title": "Quality, 7 Wastes & 20 Free Marks",
        "tagline": "Ch 14, Ch 15 & Ch 16 · Cost of Quality, Six Sigma DMAIC, Kaizen, Target Cost, 5Ss, 7 Wastes & Prof Skills",
        "chapters": [14, 15, 16],
        "themeSetting": "Zero-Defect Factory & CBE Exam Desk",
        "coldOpenGag": "Dan finally notices a shiny folder labelled '20 Free Professional Skills Marks' sitting untouched next to the Six Sigma Lean assembly line.",
        "models": [
            "Total Quality Management (TQM) Culture & Quality Control vs Quality Assurance",
            "4 Categories of Quality Costs (Conformance: Prevention, Appraisal | Non-Conformance: Internal Failure, External Failure)",
            "Six Sigma (DMAIC: Define, Measure, Analyse, Improve, Control; 3.4 Defects per Million / 99.99966%)",
            "Pareto 80/20 & Ishikawa Fishbone Root-Cause Thinking",
            "Target Costing & Cost Gap + Value Analysis (Use/Functional vs Esteem/Aesthetic Value)",
            "Kaizen Costing vs Target Costing (Production Phase Continuous Incremental Cuts vs Design Phase)",
            "Product Life-Cycle Costing (R&D through Decommissioning)",
            "Lean Production: 5 Ss (Sort, Set in Order, Shine, Standardise, Sustain), JIT & Lean MIS",
            "All 7 Wastes of Lean / TIMWOOD (Over-production, Inventory, Waiting, Defective Units, Motion, Transportation, Over-processing)",
            "Ch 15 & 16 Exam Split: 20 Professional Skills Marks (Communication, Analysis & Evaluation, Scepticism, Commercial Acumen) + CBE Workspace Tactics",
        ],
        "questionTypes": [
            "Classify & interpret Cost of Quality report (Prevention/Appraisal shift reducing Internal/External Failure costs)",
            "Apply Kaizen Costing, Target Costing Cost Gap closure & Lean 7 Wastes / JIT to a manufacturing/tech case (Belivat / Assynt)",
            "Maximize all 20 Professional Skills marks (proper Memo/Report headers, challenging board assumptions with Scepticism, commercial realism & clean CBE Spreadsheet formulas)",
        ],
        "cbeIds": ["cbe-q2", "cbe-q40", "cbe-q32"],
    },
    {
        "ep": 11,
        "title": "The 123-Formula & Variance Vault",
        "tagline": "Complete Quantitative Blitz · All 101 Formulas, All 17 Variances & All 5 Cost-Sheet Rules in One Sitcom",
        "chapters": [3, 4, 5, 7, 10, 11, 13, 14],
        "themeSetting": "Babi's Locked Steel Formula Vault",
        "coldOpenGag": "With 10 minutes on a flashing red sitcom clock, Dan cracks open Babi's steel vault holding all 123 formula cards from the entire syllabus.",
        "models": [
            "Complete Risk Math Suite (EV, Variance, Std Dev, Sensitivity Margin)",
            "EMA Math Suite (Env Cost %, Material Loss Mass Balance, ABC Cost Driver Rate, Life-Cycle Cost)",
            "Forecasting & Learning Curve Suite (High-Low, Regression Slope b & Intercept a, Learning Curve Y = aX^b)",
            "Full 17-Variance Architecture (Sales Price/Vol/Mix/Qty, Material Price/Usage/Mix/Yield, Labour Rate/Eff/Idle, VOH/FOH Exp/Vol, Planning & Operational)",
            "Analytics & Quality Math (r, r², NPS, Quality Cost %, Target Cost & Gap, Six Sigma 3.4 DPMO)",
            "Wastage Gross-Up Trap (Required Input = Net / (1 - w)) & Labour Idle Time Gross-Up (Paid Hours = Productive / (1 - idle))",
            "Full Ratio & Valuation Toolkit (ROCE Pyramid, ROE, EPS/P/E/TSR/Dividend Cover, Working Capital Days, Operational vs Financial Gearing, NPV/IRR/MIRR)",
            "Divisional Math Vault (ROI, RI, EVA®, NOPAT, WACC, Kd(1-t), MVA, Min/Max Transfer Price Bounds)",
        ],
        "questionTypes": [
            "Spot subtle calculation exam traps instantly (Wastage 100/(100-w) gross-up, Opening Capital Employed in EVA®, Operational Gearing = Contribution/PBIT, Excel =NPV() Period 0)",
            "Bridge numbers straight to marks: NEVER dump an un-interpreted ratio — tie every variance or metric back to scenario cause & strategic effect",
        ],
        "cbeIds": ["cbe-q7", "cbe-q4", "cbe-q32", "cbe-q40"],
    },
    {
        "ep": 12,
        "title": "The Grand Question Blueprint",
        "tagline": "Grand Series Finale · Section A (50m) & Section B (2×25m) Requirement Archetypes & Exam Day Playbook",
        "chapters": [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16],
        "themeSetting": "Exam Morning Auditorium & Ghost of the Examiner Stage",
        "coldOpenGag": "Exam morning dawns — the Ghost of the APM Examiner materializes at the whiteboard holding both Section A and Section B scripts while Dan's pen runs out of ink.",
        "models": [
            "Exam Archetype 1: Evaluate Board Report & Current Performance Metrics (Ch 1 + 8 + 10 -> Report Structure, Strategic Alignment & Missing KPIs)",
            "Exam Archetype 2: Strategy Selection + Model Critique + Redesign (Ch 2 + 12 + 13 -> BSC, Building Block, Performance Pyramid or VFM 3 Es)",
            "Exam Archetype 3: Divisional Appraisal, EVA®/ROI/RI/Transfer Pricing + Behavioural Fallout (Ch 9 + 11 -> Hopwood, Vroom, Dysfunctional Behaviours)",
            "Exam Archetype 4: Uncertainty, Beyond Budgeting, Structures & Quality/Lean Redesign (Ch 3 + 5 + 6 + 14 -> Regret/EV, ZBB/Beyond Budgeting, SHIP/7S/BPR, CoQ/Kaizen/7 Wastes)",
            "Exam Archetype 5: ESG, EMA, Big Data 5 Vs & Algorithmic/Data Ethics (Ch 4 + 7 -> <IR>, US EPA, Predictive Analytics & Governance)",
            "100-Mark Time & Professional Skills Battle Plan (97.5m Sec A [40+10], 48.75m x 2 Sec B [20+5], Scepticism & Commercial Acumen on every exhibit)",
        ],
        "questionTypes": [
            "Cross-Syllabus Synthesis: How Section A stitches Strategy + Reporting Critique + Divisional/ESG/Tech Models seamlessly",
            "Command Verb Decoding: 'Evaluate' vs 'Assess' vs 'Critique' vs 'Recommend' & earning full Professional Skills marks",
        ],
        "cbeIds": ["cbe-q1", "cbe-q3", "cbe-q7", "cbe-q18", "cbe-q21", "cbe-q58"],
    },
]


def safe_txt(s: str) -> str:
    rep = {
        "\u2014": "-", "\u2013": "-", "\u2018": "'", "\u2019": "'",
        "\u201c": '"', "\u201d": '"', "\u2192": "->", "\u2190": "<-",
        "\u00d7": "x", "\u00b2": "^2", "\u2022": "-", "\u00ae": "", "\u2122": "",
        "\u2248": "~", "\u2265": ">=", "\u2264": "<=", "\u2260": "!=",
    }
    out = str(s or "")
    for k, v in rep.items():
        out = out.replace(k, v)
    return out.encode("ascii", "ignore").decode("ascii").strip()


def load_api_keys() -> list[tuple[str, str]]:
    keys = []
    env_path = os.path.join(ROOT, ".env")
    if os.path.exists(env_path):
        with open(env_path, encoding="utf-8") as f:
            for ln in f:
                m = re.match(r"^GEMINI_API_KEY\s*=\s*(.+)$", ln.strip())
                if m:
                    val = m.group(1).strip().strip("\"'")
                    if val:
                        keys.append(("env", val))
    for var in ("PODCAST_GEMINI_API_KEY", "GEMINI_API_KEY"):
        val = os.environ.get(var, "").strip()
        if val and not any(v == val for _, v in keys):
            keys.append((var, val))
    return keys


def build_episode_source_bundle(ep_cfg: dict) -> dict:
    chapters = {c["chapter"]: c for c in json.load(open(CHAPTERS_PATH, encoding="utf-8"))}
    fc_list = json.load(open(FLOWCHARTS_PATH, encoding="utf-8"))
    fc_by_ch = {item["chapter"]: item for item in fc_list if isinstance(item, dict) and "chapter" in item}
    fm = json.load(open(FORMULAS_PATH, encoding="utf-8"))
    cbe_map = {c["id"]: c for c in json.load(open(CBE_PATH, encoding="utf-8"))}

    ch_nums = ep_cfg["chapters"]
    ch_summaries = []
    source_texts = []
    matched_formulas = []

    for cnum in ch_nums:
        ch = chapters.get(cnum)
        if not ch:
            continue
        sec_titles = [s.get("heading") or s.get("title") or "" for s in fc_by_ch.get(cnum, {}).get("sections", [])]
        ch_summaries.append({
            "chapter": cnum,
            "title": ch["title"],
            "syllabusArea": ch["syllabusArea"],
            "objectives": ch.get("objectives", []),
            "flowchartSections": sec_titles,
        })
        # Gather concise source snippets from KapPok + Babi + Study Text
        for field in ("pocketPdfUrl", "babiPdfUrl"):
            rel = (ch.get(field) or "").lstrip("./").replace("/", os.sep)
            p = os.path.join(ROOT, rel) if rel else ""
            if p and os.path.exists(p):
                d = pymupdf.open(p)
                txt = "\n".join(pg.get_text("text") for pg in d)
                source_texts.append(f"=== CH {cnum} ({field}) ===\n{txt[:6500]}")
        if cnum in (15, 16) or len("\n".join(source_texts)) < 3000:
            rel = (ch.get("pdfUrl") or "").lstrip("./").replace("/", os.sep)
            p = os.path.join(ROOT, rel) if rel else ""
            if p and os.path.exists(p):
                d = pymupdf.open(p)
                txt = "\n".join(pg.get_text("text") for pg in d)
                source_texts.append(f"=== CH {cnum} (Study Text) ===\n{txt[:4500]}")

        for f in fm.get("formulas", []):
            if f.get("chapter") == cnum:
                matched_formulas.append(f)

    if ep_cfg["ep"] == 11:
        matched_formulas = list(fm.get("formulas", []))
        source_texts = [
            f"ALL 101 FORMULAS:\n{json.dumps(fm['formulas'], ensure_ascii=False)[:22000]}",
            f"ALL 17 QUICK VARIANCES:\n{json.dumps(fm['quickVarianceSheet'], ensure_ascii=False)[:6000]}",
            f"ALL 5 COST SHEET RULES:\n{json.dumps(fm['costSheet'], ensure_ascii=False)}",
        ]
    elif ep_cfg["ep"] == 3:
        source_texts.append(f"QUICK VARIANCES REFERENCE:\n{json.dumps(fm['quickVarianceSheet'], ensure_ascii=False)[:5000]}")
    elif ep_cfg["ep"] == 12:
        source_texts = [
            "ALL 16 CHAPTER OBJECTIVES:\n" + "\n".join(f"Ch {c['chapter']}: {c['title']} -> {'; '.join(c.get('objectives', [])[:4])}" for c in chapters.values()),
            "CBE CASES SAMPLES:\n" + "\n".join(f"{c.get('id')} ({c.get('title')}): {[ex.get('title') for ex in c.get('exhibits', [])[:5]]}" for c in cbe_map.values()),
        ]

    cbes = []
    for cid in ep_cfg.get("cbeIds", []):
        c = cbe_map.get(cid)
        if c:
            cbes.append({
                "id": cid,
                "title": c.get("title"),
                "exhibits": [ex.get("title") for ex in c.get("exhibits", [])[:5]],
            })

    return {
        "ch_summaries": ch_summaries,
        "formulas": matched_formulas,
        "cbes": cbes,
        "blob": "\n\n".join(source_texts),
    }


def _call_gemini_json(system_prompt: str, user_msg: str, keys: list[tuple[str, str]]) -> dict | list | None:
    payload = json.dumps({
        "systemInstruction": {"parts": [{"text": system_prompt}]},
        "contents": [{"role": "user", "parts": [{"text": user_msg}]}],
        "generationConfig": {"temperature": 0.78, "maxOutputTokens": 12288, "responseMimeType": "application/json"},
    }).encode("utf-8")

    for kname, api_key in keys:
        for model in ("gemini-2.5-flash", "gemini-3.5-flash-lite"):
            url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={urllib.parse.quote(api_key)}"
            for att in range(1, 4):
                req = urllib.request.Request(url, data=payload, headers={"Content-Type": "application/json"}, method="POST")
                try:
                    with urllib.request.urlopen(req, timeout=120) as r:
                        obj = json.loads(r.read().decode("utf-8"))
                    raw = "".join(p.get("text", "") for p in obj["candidates"][0]["content"]["parts"])
                    return json.loads(raw)
                except urllib.error.HTTPError as e:
                    body = e.read().decode("utf-8", "replace")
                    if e.code == 404 or (e.code == 429 and "perday" in body.lower()):
                        break
                    if e.code in (429, 503):
                        time.sleep(8 * att)
                        continue
                    raise RuntimeError(f"Text HTTP {e.code} ({kname}/{model}): {body[:240]}")
                except Exception:
                    if att == 3:
                        break
    return None


def generate_episode_script(ep_cfg: dict, bundle: dict, keys: list[tuple[str, str]], cache_path: str) -> dict:
    if os.path.exists(cache_path):
        cached = json.load(open(cache_path, encoding="utf-8"))
        acts = cached.get("acts", [])
        words = sum(len(t["text"].split()) for a in acts for t in a.get("turns", []))
        if len(acts) == 8 and all(len(a.get("turns", [])) == 3 for a in acts) and words >= 1220:
            print(f"CACHED Script Ep {ep_cfg['ep']:02d}: 8 acts, 24 turns, {words} words", flush=True)
            return cached

    system_prompt = """You are head sitcom writer for "The Finale: Night Before APM" — a hilarious, razor-sharp, wildly informative 10-minute animated Stickman Sitcom for ACCA APM candidates!
Cast (STRICTLY alternating 2 speakers in every Act!):
- Dan: panicked yet lovable ACCA candidate staying up late at Study HQ with coffee mugs & sticky notes, inventing awful shortcuts, falling for examiner traps, asking blunt exam questions.
- Denitta: brilliant, witty, mercilessly sharp senior APM tutor who loves hitting the red "Trap Siren", demolishing Dan's myths with comedy, AND teaching EVERY model (even the tiniest niche ones!), chapter summary, formula logic, and exact exam-question blueprint in rich technical depth!

MANDATORY EPISODE STRUCTURE — EXACTLY 8 ACTS, AND EXACTLY 3 ALTERNATING TURNS PER ACT (24 TURNS TOTAL!):
Turn order rule across all 24 turns so global sequence alternates Dan, Denitta, Dan, Denitta...:
- Odd Acts (1, 3, 5, 7): turns = [Dan, Denitta, Dan]
- Even Acts (2, 4, 6, 8): turns = [Denitta, Dan, Denitta]
CHECK THAT PARITY CAREFULLY! Act 1 ends on Dan -> Act 2 starts on Denitta -> ends on Denitta -> Act 3 starts on Dan... Never two same speakers in a row anywhere!

8-ACT SITCOM ARCHITECTURE:
- Act 1 (layout: "cold_open", sfxCue: "pop"): Sitcom cold open comedy sketch setting up the episode's panic + hook into why these chapters/topics matter!
- Act 2 (layout: "title_card", sfxCue: "title_sting"): Theme sting title card + BIG PICTURE CHAPTER SUMMARIES (what each chapter in this episode is genuinely about and how it links to the APM exam!).
- Act 3 (layout: "models_atlas", sfxCue: "swoosh"): Deep dive on the CORE flagship models of the episode (explain HOW each model works, not just name-dropping!).
- Act 4 (layout: "micro_spotlight", sfxCue: "trap_buzzer"): "DON'T FORGET THE LITTLE MODELS!" Sitcom spotlight drilling EVERY niche/small framework listed in the episode brief so zero exam curveballs surprise Dan!
- Act 5 (layout: "formula_lab", sfxCue: "ding"): Formulas, Ratios & Math Traps on the whiteboard (every key formula in plain English + exact exam calculation pitfalls; or quantitative metrics logic if non-math!).
- Act 6 (layout: "compare_split", sfxCue: "rimshot"): Head-to-head Sitcom Debate / Comparison vs Examiner Misconceptions!
- Act 7 (layout: "exam_sketch", sfxCue: "trap_buzzer"): "THE EXAM QUESTION CLINIC!" Dan reads panicked Section A (50m) & Section B (25m) requirements while Denitta dissects all the specific exam question types, command verbs & mark-scheme blueprints from these chapters!
- Act 8 (layout: "cliffhanger_tag", sfxCue: "celebrate"): Rapid Top-3 Golden Exam Rules + hilarious Sitcom Tag / Cliffhanger leading cleanly toward the next episode!

SPOKEN WORD TARGET — CRITICAL FOR 10-MINUTE RUNTIME:
- Gemini TTS speaks at ~132 words/minute. To hit ~9.5 to 10.6 minutes, total spoken words across all 24 turns MUST be **1,280 to 1,450 words** (~54 to 62 words per turn, ~160 to 185 words per Act!).
- Plain natural spoken comedy & teaching prose ONLY — NO "Dan:", NO markdown asterisks, NO stage bracket notes! Use punchy jokes, rhetorical questions, concrete ACCA examples, and crystal-clear teaching.
- Each turn MUST also include `"pose"` chosen from `["idle", "explain", "point_board", "panic", "coffee", "celebrate"]` and optional `"sfx"` (`""`, `"rimshot"`, `"ding"`, `"trap_buzzer"`, `"pop"`, `"gasp_drop"` — max 1 per Act!).

VISUAL `spec` SCHEMAS BY `layout` (keep screen strings concise & ASCII clean!):
- `"cold_open"`: `{"setting": str, "hookHeadline": str, "subLine": str, "starring": [4 short strings]}`
- `"title_card"`: `{"bannerTitle": str}`
- `"models_atlas"` / `"micro_spotlight"`: `{"bannerTitle": str, "cards": [{"title": str, "detail": str, "trap": str, "theme": "blue"|"emerald"|"amber"|"indigo"|"rose"}] (4 to 6 cards!)}`
- `"formula_lab"`: `{"bannerTitle": str, "formulas": [{"name": str, "equation": str, "takeaway": str, "theme": "blue"|"emerald"|"indigo"|"amber"}] (3 or 4 cards)}`
- `"compare_split"`: `{"bannerTitle": str, "leftTitle": str, "leftItems": [4 short strings], "rightTitle": str, "rightItems": [4 short strings]}`
- `"exam_sketch"`: `{"bannerTitle": str, "scenario": str, "archetypes": [{"verb": str, "blueprint": str}] (3 or 4 items)}`
- `"cliffhanger_tag"`: `{"bannerTitle": str, "cliffhanger": str, "rules": [3 crisp exam rules]}`"""

    user_msg = (
        f"Write Episode {ep_cfg['ep']} of 12 for 'The Finale': \"{ep_cfg['title']}\"\n"
        f"Tagline: {ep_cfg['tagline']}\n"
        f"Cold Open Premise: {ep_cfg['coldOpenGag']}\n"
        f"Chapters covered: {json.dumps(bundle['ch_summaries'], ensure_ascii=False)}\n"
        f"MANDATORY MODELS TO COVER THOROUGHLY (include EVERY ONE, big and tiny!):\n{json.dumps(ep_cfg['models'], ensure_ascii=False)}\n"
        f"FORMULAS TO COVER ({len(bundle['formulas'])}):\n{json.dumps(bundle['formulas'][:32], ensure_ascii=False)}\n"
        f"EXAM QUESTION ARCHETYPES & CBE LINKS:\n{json.dumps(ep_cfg['questionTypes'], ensure_ascii=False)}\nRelevant CBEs: {json.dumps(bundle['cbes'], ensure_ascii=False)}\n\n"
        f"CHAPTER NOTES & STUDY EXTRACTS:\n{bundle['blob'][:22000]}\n\n"
        "REMEMBER STRICT RULES:\n"
        "1. Output strictly JSON: {\"acts\": [{\"act\": 1, \"actLabel\": \"...\", \"setName\": \"...\", \"layout\": \"...\", \"sfxCue\": \"...\", \"spec\": {...}, \"turns\": [{\"speaker\": \"Dan\"|\"Denitta\", \"pose\": \"...\", \"sfx\": \"\", \"text\": \"...\"}, ...]}, ...]} with 8 acts and 3 turns each (24 turns total).\n"
        "2. Speaker parity: Acts 1,3,5,7 MUST have turns [Dan, Denitta, Dan]; Acts 2,4,6,8 MUST have turns [Denitta, Dan, Denitta].\n"
        "3. LENGTH: Write ~55-65 words per turn so the 24 turns total **1,300 to 1,440 words** (~10 min spoken runtime!). Cover every single model and exam question type in detail!"
    )

    doc = _call_gemini_json(system_prompt, user_msg, keys)
    if isinstance(doc, list):
        doc = {"acts": doc}
    if not isinstance(doc, dict) or len(doc.get("acts", [])) != 8:
        raise RuntimeError(f"Failed generating 8-act script for Ep {ep_cfg['ep']}")

    # Enforce exact parity & 3 turns per act cleanly
    for a_i, act in enumerate(doc["acts"]):
        act["act"] = a_i + 1
        expected = ["Dan", "Denitta", "Dan"] if (a_i + 1) % 2 == 1 else ["Denitta", "Dan", "Denitta"]
        turns = list(act.get("turns") or [])[:3]
        while len(turns) < 3:
            turns.append({"speaker": expected[len(turns)], "pose": "explain", "sfx": "", "text": "And remember to tie every point directly back to the scenario exhibits for full marks."})
        for t_i in range(3):
            turns[t_i]["speaker"] = expected[t_i]
            turns[t_i]["pose"] = turns[t_i].get("pose") or ("panic" if expected[t_i] == "Dan" else "point_board")
            turns[t_i]["sfx"] = turns[t_i].get("sfx") or ""
            turns[t_i]["text"] = safe_txt(turns[t_i].get("text", ""))
        act["turns"] = turns

    words = sum(len(t["text"].split()) for a in doc["acts"] for t in a["turns"])
    print(f"  Script Ep {ep_cfg['ep']:02d} initial: {words} words", flush=True)
    best_doc = doc
    best_dist = abs(words - 1460)

    for round_i in range(4):
        if 1380 <= words <= 1580:
            break
        short_acts = [
            {
                "act": a["act"],
                "actLabel": a.get("actLabel", ""),
                "currentWords": sum(len(t["text"].split()) for t in a["turns"]),
                "turns": a["turns"],
            }
            for a in best_doc["acts"]
        ]
        if words < 1380:
            need = max(180, 1460 - words)
            targets = [x for x in short_acts if x["currentWords"] < 185] or sorted(short_acts, key=lambda z: z["currentWords"])[:5]
            exp_msg = (
                f"Currently total spoken words across all 8 acts is {words} words (too short for 10 min!). Need +{need} MORE words so total reaches ~1,460 words!\n"
                f"EXPAND every turn inside these {len(targets)} Acts so EACH turn is **64 to 76 words** (~195-220 words per listed Act!). Keep jokes sharp AND add concrete syllabus examples, formulas, niche distinctions, and exam traps.\n"
                f"Keep exact speakers inside each turn unchanged.\n\n"
                f"ACTS TO EXPAND:\n{json.dumps(targets, ensure_ascii=False)}\n\n"
                'Return strict JSON: {"acts": [{"act": <int>, "turns": [{"speaker": "...", "pose": "...", "sfx": "...", "text": "..."}, ...]}, ...]}'
            )
        else:
            targets = sorted(short_acts, key=lambda z: -z["currentWords"])[:4]
            exp_msg = (
                f"Currently total spoken words is {words} words (too long). Slightly tighten each turn in these {len(targets)} Acts to ~55 words without losing models or formulas.\n"
                f"ACTS TO TRIM:\n{json.dumps(targets, ensure_ascii=False)}\n\n"
                'Return strict JSON: {"acts": [{"act": <int>, "turns": [{"speaker": "...", "pose": "...", "sfx": "...", "text": "..."}, ...]}, ...]}'
            )
        exp_doc = _call_gemini_json("You refine 2-speaker ACCA APM sitcom dialogue hitting exact word counts. Output ONLY JSON.", exp_msg, keys)
        a_list = exp_doc if isinstance(exp_doc, list) else (exp_doc.get("acts", []) if isinstance(exp_doc, dict) else [])
        if a_list:
            by_a = {a.get("act"): a for a in a_list if isinstance(a, dict) and a.get("act")}
            merged = json.loads(json.dumps(best_doc))
            for idx, act in enumerate(merged["acts"]):
                upd = by_a.get(act["act"])
                if upd and len(upd.get("turns", [])) == 3:
                    for ti in range(3):
                        if upd["turns"][ti].get("text"):
                            merged["acts"][idx]["turns"][ti]["text"] = safe_txt(upd["turns"][ti]["text"])
            new_w = sum(len(t["text"].split()) for a in merged["acts"] for t in a["turns"])
            print(f"  Script Ep {ep_cfg['ep']:02d} adjust {round_i+1}: {new_w} words", flush=True)
            if abs(new_w - 1460) < best_dist:
                best_dist = abs(new_w - 1460)
                best_doc = merged
                words = new_w

    os.makedirs(os.path.dirname(cache_path), exist_ok=True)
    with open(cache_path, "w", encoding="utf-8") as f:
        json.dump(best_doc, f, ensure_ascii=False, indent=2)
    return best_doc


_EXHAUSTED_DAILY = set()


def decode_inline_audio(raw_bytes: bytes, mime: str) -> tuple[np.ndarray, int]:
    if raw_bytes[:4] == b"RIFF" or "wav" in (mime or "").lower():
        with wave.open(io.BytesIO(raw_bytes), "rb") as wf:
            sr = wf.getframerate()
            frames = wf.readframes(wf.getnframes())
            n_ch = wf.getnchannels()
        arr = np.frombuffer(frames, dtype=np.int16).astype(np.float32) / 32768.0
        if n_ch > 1:
            arr = arr.reshape(-1, n_ch).mean(axis=1)
        return arr, sr
    m = re.search(r"rate=(\d+)", mime or "")
    sr = int(m.group(1)) if m else 24000
    return np.frombuffer(raw_bytes, dtype=np.int16).astype(np.float32) / 32768.0, sr


def trim_edge_silence(arr: np.ndarray, sr: int, thresh: float = 0.006, pad_sec: float = 0.07) -> np.ndarray:
    idx = np.where(np.abs(arr) > thresh)[0]
    if len(idx) == 0:
        return arr
    pad = int(pad_sec * sr)
    return arr[max(0, idx[0] - pad):min(len(arr), idx[-1] + pad)]


def synth_4turn_chunk(turns_4: list[dict], keys: list[tuple[str, str]], ep_num: int, chunk_idx: int) -> tuple[np.ndarray, int, str]:
    import io
    v3_parts = []
    v25_lines = [
        "Perform an energetic, sharp, witty ACCA APM comedy-sitcom study episode. "
        "Dan sounds lively, expressive, and slightly stressed; Denitta sounds crisp, funny, confident, and warm."
    ]
    for t in turns_4:
        sp = t["speaker"]
        style = (
            "expressive, witty, panicked-student sitcom co-host"
            if sp == "Dan"
            else "sharp, warm, comedic-yet-authoritative ACCA APM tutor"
        )
        v3_parts.append({"text": t["text"], "speechMetadata": {"speaker": sp, "style": style}})
        v25_lines.append(f"{sp}: {t['text']}")

    v3_payload = json.dumps({
        "contents": [{"role": "user", "parts": v3_parts}],
        "generationConfig": {
            "responseModalities": ["AUDIO"],
            "speechConfig": {
                "multiSpeakerVoiceConfig": {
                    "speakerVoiceConfigs": [
                        {"speaker": "Dan", "voiceConfig": {"prebuiltVoiceConfig": {"voiceName": "Puck"}}},
                        {"speaker": "Denitta", "voiceConfig": {"prebuiltVoiceConfig": {"voiceName": "Kore"}}},
                    ]
                }
            },
        },
    }).encode("utf-8")

    v25_payload = json.dumps({
        "contents": [{"parts": [{"text": "\n".join(v25_lines)}]}],
        "generationConfig": {
            "responseModalities": ["AUDIO"],
            "speechConfig": {
                "multiSpeakerVoiceConfig": {
                    "speakerVoiceConfigs": [
                        {"speaker": "Dan", "voiceConfig": {"prebuiltVoiceConfig": {"voiceName": "Puck"}}},
                        {"speaker": "Denitta", "voiceConfig": {"prebuiltVoiceConfig": {"voiceName": "Kore"}}},
                    ]
                }
            },
        },
    }).encode("utf-8")

    models = (
        "gemini-3.8-flash-tts",
        "gemini-3.8-flash-lite-tts",
        "gemini-3.1-flash-tts-preview",
        "gemini-2.5-pro-preview-tts",
        "gemini-2.5-flash-preview-tts",
    )
    for model in models:
        pt_day = time.strftime("%Y-%m-%d", time.gmtime(time.time() - 8 * 3600))
        for kname, api_key in keys:
            if (kname, model, pt_day) in _EXHAUSTED_DAILY:
                continue
            payload = v25_payload if model.startswith(("gemini-2.5", "gemini-3.1")) else v3_payload
            url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={urllib.parse.quote(api_key)}"
            for att in range(1, 5):
                req = urllib.request.Request(url, data=payload, headers={"Content-Type": "application/json"}, method="POST")
                try:
                    with urllib.request.urlopen(req, timeout=140) as resp:
                        obj = json.loads(resp.read().decode("utf-8"))
                    parts = obj.get("candidates", [{}])[0].get("content", {}).get("parts", [])
                    for p in parts:
                        inline = p.get("inlineData") or {}
                        if inline.get("data"):
                            raw = base64.b64decode(inline["data"])
                            if raw[:4] == b"RIFF" or "wav" in (inline.get("mimeType") or "").lower():
                                with wave.open(io.BytesIO(raw), "rb") as wf:
                                    sr = wf.getframerate()
                                    frames = wf.readframes(wf.getnframes())
                                    n_ch = wf.getnchannels()
                                arr = np.frombuffer(frames, dtype=np.int16).astype(np.float32) / 32768.0
                                if n_ch > 1:
                                    arr = arr.reshape(-1, n_ch).mean(axis=1)
                            else:
                                m = re.search(r"rate=(\d+)", inline.get("mimeType") or "")
                                sr = int(m.group(1)) if m else 24000
                                arr = np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0
                            print(f"  TTS Ep{ep_num:02d} Chunk{chunk_idx} ({kname}/{model}): {len(arr)/sr:.2f}s @ {sr}Hz", flush=True)
                            return arr, sr, model
                    raise RuntimeError("Empty audio response")
                except urllib.error.HTTPError as e:
                    body = e.read().decode("utf-8", "replace")
                    if e.code == 404:
                        _EXHAUSTED_DAILY.add((kname, model, pt_day))
                        break
                    if e.code == 400 and ("speech_metadata" in body.lower() or "speech metadata" in body.lower()) and payload != v25_payload:
                        payload = v25_payload
                        continue
                    if e.code == 429:
                        bl = body.lower()
                        if any(tok in bl for tok in ("perday", "per_day", "daily", '"limit": 0', '"limit":0')):
                            print(f"  Daily quota reached on {kname}/{model}, switching...", flush=True)
                            _EXHAUSTED_DAILY.add((kname, model, pt_day))
                            break
                        m_w = re.search(r"retry in\s+([\d.]+)s", body, re.I)
                        wait_s = float(m_w.group(1)) + 2.0 if m_w else 22.0
                        print(f"  RPM pause on {kname}/{model}: sleeping {wait_s:.1f}s...", flush=True)
                        time.sleep(wait_s)
                        continue
                    if e.code in (500, 503) and att < 4:
                        time.sleep(5 * att)
                        continue
                    raise RuntimeError(f"TTS HTTP {e.code} ({kname}/{model}): {body[:260]}")
    raise RuntimeError(f"All Gemini TTS models/keys exhausted for Ep {ep_num} Chunk {chunk_idx}")


def align_turns_in_chunk(arr: np.ndarray, sr: int, turns_k: list[dict]) -> list[float]:
    dur = len(arr) / sr
    n = len(turns_k)
    if n <= 1:
        return [0.0, dur]

    win = int(0.02 * sr)
    hop = int(0.01 * sr)
    rms_t, rms_v = [], []
    for i in range(0, max(1, len(arr) - win), hop):
        rms_t.append(i / sr)
        rms_v.append(float(np.sqrt(np.mean(arr[i:i + win] ** 2))))
    rms_v = np.array(rms_v)
    peak = float(np.max(rms_v)) if len(rms_v) else 1.0
    quiet_th = max(0.004, peak * 0.045)
    is_q = rms_v < quiet_th

    silences = []
    in_s, s0 = False, 0
    for j, q in enumerate(is_q):
        if q and not in_s:
            in_s, s0 = True, j
        elif not q and in_s:
            in_s = False
            s_t, e_t = rms_t[s0], rms_t[j]
            if 1.0 < s_t < dur - 1.0 and (e_t - s_t) >= 0.14:
                silences.append(((s_t + e_t) * 0.5, e_t - s_t))

    words = [max(5, len(t["text"].split())) for t in turns_k]
    tot_w = sum(words)
    cum = np.cumsum(words)[:-1] / tot_w * dur

    best_cuts = list(cum)
    best_cost = 1e9
    if len(silences) >= n - 1:
        from itertools import combinations
        cand_sil = silences
        if len(silences) > 22:
            keep = set()
            for t_exp in cum:
                nearest = sorted(silences, key=lambda x: abs(x[0] - t_exp))[:5]
                keep.update(nearest)
            cand_sil = sorted(keep, key=lambda x: x[0])
        for combo in combinations(cand_sil, n - 1):
            cost = 0.0
            for ci, (t_s, gap_len) in enumerate(combo):
                cost += ((t_s - cum[ci]) ** 2) - min(0.9, gap_len) * 8.0
            if cost < best_cost:
                best_cost = cost
                best_cuts = [c[0] for c in combo]
    else:
        best_cuts = []
        used = set()
        for ci, t_exp in enumerate(cum):
            best_t, best_d = t_exp, 1e9
            for idx_s, (t_s, gap_len) in enumerate(silences):
                if idx_s in used:
                    continue
                if abs(t_s - t_exp) < min(12.0, dur * 0.25) and abs(t_s - t_exp) < best_d:
                    best_d = abs(t_s - t_exp)
                    best_t = t_s
                    best_idx = idx_s
            if best_d < 1e9:
                used.add(best_idx)
            best_cuts.append(best_t)
        best_cuts.sort()

    for k in range(1, len(best_cuts)):
        if best_cuts[k] <= best_cuts[k - 1] + 2.5:
            best_cuts[k] = cum[k]
    return [0.0] + best_cuts + [dur]


def synthesize_episode_audio(ep_cfg: dict, script_doc: dict, keys: list[tuple[str, str]], ep_scratch: str) -> tuple[dict, str]:
    ep_num = ep_cfg["ep"]
    out_mp3 = os.path.join(FINALE_AUDIO_DIR, f"ep{ep_num:02d}.mp3")
    tl_path = os.path.join(ep_scratch, "timeline.json")
    if os.path.exists(tl_path) and os.path.exists(out_mp3):
        tl = json.load(open(tl_path, encoding="utf-8"))
        if tl.get("totalDurationSec", 0) > 400:
            print(f"CACHED Master Audio Ep {ep_num:02d}: {tl['totalDurationSec']/60:.2f} min", flush=True)
            return tl, out_mp3

    # Flatten 8 acts x 3 turns = 24 turns -> 6 x 4-turn Gemini TTS chunks
    all_turns = []
    for act in script_doc["acts"]:
        for t in act["turns"]:
            all_turns.append({
                "act": act["act"],
                "speaker": t["speaker"],
                "pose": t.get("pose", "explain"),
                "sfx": t.get("sfx", ""),
                "text": safe_txt(t["text"]),
            })

    chunk_arrays, chunk_bounds, engines = [], [], []
    sr_global = 24000
    for c_i in range(6):
        sub_turns = all_turns[c_i * 4:(c_i + 1) * 4]
        c_wav = os.path.join(ep_scratch, f"chunk_{c_i + 1:02d}.wav")
        if os.path.exists(c_wav) and os.path.getsize(c_wav) > 10000:
            with wave.open(c_wav, "rb") as wf:
                sr = wf.getframerate()
                arr = np.frombuffer(wf.readframes(wf.getnframes()), dtype=np.int16).astype(np.float32) / 32768.0
            print(f"  CACHED Ep{ep_num:02d} Chunk {c_i+1:02d}: {len(arr)/sr:.2f}s", flush=True)
        else:
            if c_i > 0:
                time.sleep(8)
            arr, sr, mod_used = synth_4turn_chunk(sub_turns, keys, ep_num, c_i + 1)
            engines.append(mod_used)
            arr = trim_edge_silence(arr, sr)
            with wave.open(c_wav, "wb") as wf:
                wf.setnchannels(1)
                wf.setsampwidth(2)
                wf.setframerate(sr)
                wf.writeframes(np.clip(arr * 32768.0, -32768, 32767).astype(np.int16).tobytes())
        sr_global = sr
        chunk_arrays.append(arr)
        chunk_bounds.append(align_turns_in_chunk(arr, sr, sub_turns))

    gap_samples = int(INTER_CHUNK_GAP_SEC * sr_global)
    gap_zeros = np.zeros(gap_samples, dtype=np.float32)
    pieces = []
    cursor = 0.0
    timed_turns = []

    for c_i, (arr, bounds) in enumerate(zip(chunk_arrays, chunk_bounds)):
        sub_turns = all_turns[c_i * 4:(c_i + 1) * 4]
        for k_i, t_obj in enumerate(sub_turns):
            timed_turns.append({
                "turn": len(timed_turns) + 1,
                "act": t_obj["act"],
                "speaker": t_obj["speaker"],
                "pose": t_obj["pose"],
                "sfx": t_obj["sfx"],
                "text": t_obj["text"],
                "startSec": round(cursor + bounds[k_i], 3),
                "endSec": round(cursor + bounds[k_i + 1], 3),
            })
        pieces.append(arr)
        cursor += len(arr) / sr_global
        if c_i < len(chunk_arrays) - 1:
            pieces.append(gap_zeros)
            cursor += INTER_CHUNK_GAP_SEC

    full_raw = np.concatenate(pieces)
    raw_wav = os.path.join(ep_scratch, "raw.wav")
    with wave.open(raw_wav, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sr_global)
        wf.writeframes(np.clip(full_raw * 32768.0, -32768, 32767).astype(np.int16).tobytes())

    os.makedirs(FINALE_AUDIO_DIR, exist_ok=True)
    subprocess.run(
        [
            FFMPEG_BIN, "-y", "-i", raw_wav,
            "-af", "highpass=f=75,loudnorm=I=-14:TP=-1.0:LRA=11",
            "-ar", "24000", "-ac", "1", "-c:a", "libmp3lame", "-b:a", "96k", out_mp3,
        ],
        check=True,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    subprocess.run([FFMPEG_BIN, "-v", "error", "-i", out_mp3, "-f", "null", "-"], check=True)

    probe = subprocess.check_output(
        [FFMPEG_BIN, "-i", out_mp3, "-f", "null", "-"],
        stderr=subprocess.STDOUT,
        text=True,
    )
    dur_m = re.findall(r"time=(\d+):(\d+):([\d.]+)", probe)
    total_dur = cursor
    if dur_m:
        hh, mm, ss = dur_m[-1]
        total_dur = int(hh) * 3600 + int(mm) * 60 + float(ss)

    acts_meta = []
    for act in script_doc["acts"]:
        a_turns = [t for t in timed_turns if t["act"] == act["act"]]
        acts_meta.append({
            "act": act["act"],
            "actLabel": safe_txt(act.get("actLabel", f"Act {act['act']}")),
            "setName": safe_txt(act.get("setName", ep_cfg["themeSetting"])),
            "layout": act["layout"],
            "sfxCue": act.get("sfxCue", ""),
            "spec": act.get("spec", {}),
            "startSec": a_turns[0]["startSec"],
            "endSec": a_turns[-1]["endSec"],
        })

    cues = [
        {
            "turn": t["turn"],
            "act": t["act"],
            "speaker": t["speaker"],
            "pose": t["pose"],
            "sfx": t["sfx"],
            "text": t["text"],
            "startSec": t["startSec"],
            "endSec": t["endSec"],
            "startFraction": round(t["startSec"] / total_dur, 5),
            "endFraction": round(min(1.0, t["endSec"] / total_dur), 5),
        }
        for t in timed_turns
    ]

    tl = {
        "ep": ep_num,
        "totalDurationSec": round(total_dur, 3),
        "ttsEngine": engines[0] if engines else "gemini-3.8-flash-tts",
        "acts": acts_meta,
        "cues": cues,
    }
    with open(tl_path, "w", encoding="utf-8") as f:
        json.dump(tl, f, ensure_ascii=False, indent=2)
    print(f"READY Master Audio Ep {ep_num:02d}: {out_mp3} ({os.path.getsize(out_mp3)/1024/1024:.2f} MB, {total_dur/60:.2f} min)", flush=True)
    return tl, out_mp3


def load_or_init_manifest() -> dict:
    if os.path.exists(FINALE_JSON):
        data = json.load(open(FINALE_JSON, encoding="utf-8"))
        if isinstance(data, dict) and len(data.get("episodes", [])) == 12:
            return data

    eps = []
    for bp in EPISODES_BLUEPRINT:
        eps.append({
            "ep": bp["ep"],
            "title": bp["title"],
            "tagline": bp["tagline"],
            "chapters": bp["chapters"],
            "themeSetting": bp["themeSetting"],
            "coldOpenGag": bp["coldOpenGag"],
            "models": bp["models"],
            "formulasRefs": [],
            "questionTypes": bp["questionTypes"],
            "cbeIds": bp["cbeIds"],
            "audioUrl": "",
            "audioSizeBytes": 0,
            "durationSec": 600,
            "wordCount": 0,
            "ttsEngine": "",
            "acts": [],
            "cues": [],
        })

    doc = {
        "seriesTitle": "The Finale: Night Before APM",
        "subtitle": "2-Hour Stickman Sitcom Master Series · Every Chapter, Every Model, All 123 Formulas & Exam Archetypes",
        "sfx": {
            "title_sting": "./hub/audio/sfx/title_sting.mp3",
            "swoosh": "./hub/audio/sfx/swoosh.mp3",
            "trap_buzzer": "./hub/audio/sfx/trap_buzzer.mp3",
            "ding": "./hub/audio/sfx/ding.mp3",
            "rimshot": "./hub/audio/sfx/rimshot.mp3",
            "pop": "./hub/audio/sfx/pop.mp3",
            "gasp_drop": "./hub/audio/sfx/gasp_drop.mp3",
            "celebrate": "./hub/audio/sfx/celebrate.mp3",
        },
        "episodes": eps,
    }
    os.makedirs(os.path.dirname(FINALE_JSON), exist_ok=True)
    with open(FINALE_JSON, "w", encoding="utf-8") as f:
        json.dump(doc, f, ensure_ascii=False, indent=2)
    return doc


def update_manifest_episode(ep_cfg: dict, bundle: dict, tl: dict, out_mp3: str):
    doc = load_or_init_manifest()
    ep_num = ep_cfg["ep"]
    words = sum(len(c["text"].split()) for c in tl["cues"])
    formula_names = [f["name"] for f in bundle["formulas"]]
    entry = {
        "ep": ep_num,
        "title": ep_cfg["title"],
        "tagline": ep_cfg["tagline"],
        "chapters": ep_cfg["chapters"],
        "themeSetting": ep_cfg["themeSetting"],
        "coldOpenGag": ep_cfg["coldOpenGag"],
        "models": ep_cfg["models"],
        "formulasRefs": formula_names,
        "questionTypes": ep_cfg["questionTypes"],
        "cbeIds": ep_cfg["cbeIds"],
        "audioUrl": f"./hub/audio/finale/ep{ep_num:02d}.mp3",
        "audioSizeBytes": os.path.getsize(out_mp3),
        "durationSec": round(tl["totalDurationSec"]),
        "wordCount": words,
        "ttsEngine": tl.get("ttsEngine", "gemini-3.8-flash-tts"),
        "acts": tl["acts"],
        "cues": tl["cues"],
    }
    doc["episodes"] = [entry if e["ep"] == ep_num else e for e in doc["episodes"]]
    with open(FINALE_JSON, "w", encoding="utf-8") as f:
        json.dump(doc, f, ensure_ascii=False, indent=2)


def bump_sw_cache() -> str:
    sw_path = os.path.join(ROOT, "sw.js")
    src = open(sw_path, encoding="utf-8").read()
    m = re.search(r"CACHE_NAME\s*=\s*'apm-study-hub-v(\d+)'", src)
    if m:
        nxt = int(m.group(1)) + 1
        src = re.sub(r"CACHE_NAME\s*=\s*'apm-study-hub-v\d+'", f"CACHE_NAME = 'apm-study-hub-v{nxt}'", src, count=1)
        open(sw_path, "w", encoding="utf-8").write(src)
        return f"apm-study-hub-v{nxt}"
    return ""


def git_commit_and_push_episode(ep_num: int, title: str):
    env = os.environ.copy()
    env["GIT_TERMINAL_PROMPT"] = "0"
    files = [
        f"hub/audio/finale/ep{ep_num:02d}.mp3",
        "hub/data/finale-series.json",
        "sw.js",
        "hub/scripts/build_finale_series.py",
    ]
    for extra in ("index.html", "hub/app.js", "hub/finale-player.js", "hub/styles.css", "hub/audio/sfx"):
        if subprocess.check_output(["git", "status", "--porcelain", extra], cwd=ROOT, text=True).strip():
            files.append(extra)
    subprocess.run(["git", "add", *files], cwd=ROOT, check=True, env=env)
    msg = f"Add The Finale Ep {ep_num:02d} Gemini TTS Stickman Sitcom ({title})"
    subprocess.run(["git", "commit", "-m", msg], cwd=ROOT, check=True, env=env)
    subprocess.run(["git", "push", "origin", "main"], cwd=ROOT, check=True, env=env)
    rev = subprocess.check_output(["git", "rev-parse", "--short", "HEAD"], cwd=ROOT, text=True).strip()
    print(f"GIT PUSHED Finale Ep {ep_num:02d}: commit {rev} -> origin/main", flush=True)


def main():
    if "--init-manifest" in sys.argv:
        load_or_init_manifest()
        print("Initialized hub/data/finale-series.json", flush=True)
        return
    keys = load_api_keys()
    if not keys:
        raise RuntimeError("No Gemini API key configured.")
    script_only = "--script-only" in sys.argv
    no_push = "--no-push" in sys.argv
    target_eps = [bp["ep"] for bp in EPISODES_BLUEPRINT]
    for arg in sys.argv[1:]:
        if arg.startswith("--episodes="):
            target_eps = [int(x) for x in arg.split("=", 1)[1].split(",") if x.strip().isdigit()]

    for ep_num in target_eps:
        ep_cfg = next(bp for bp in EPISODES_BLUEPRINT if bp["ep"] == ep_num)
        print(f"\n================ FINALE EP {ep_num:02d}: {ep_cfg['title']} ================", flush=True)
        ep_scratch = os.path.join(SCRATCH_ROOT, f"ep{ep_num:02d}")
        os.makedirs(ep_scratch, exist_ok=True)
        bundle = build_episode_source_bundle(ep_cfg)
        script_doc = generate_episode_script(ep_cfg, bundle, keys, os.path.join(ep_scratch, "script.json"))
        if script_only:
            continue
        tl, out_mp3 = synthesize_episode_audio(ep_cfg, script_doc, keys, ep_scratch)
        update_manifest_episode(ep_cfg, bundle, tl, out_mp3)
        sw_ver = bump_sw_cache()
        print(f"Updated finale-series.json + sw.js ({sw_ver})", flush=True)
        if not no_push:
            git_commit_and_push_episode(ep_num, ep_cfg["title"])


if __name__ == "__main__":
    main()
