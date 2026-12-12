Research notes were appended incrementally to [neon_notes.md](file:///C:/Users/lokes/Documents/Projects/personal/trupeer-assignment/research/trupeer/neon_notes.md), and this final report is also saved to [neon_report.md](file:///C:/Users/lokes/Documents/Projects/personal/trupeer-assignment/research/trupeer/neon_report.md).

---

# Trupeer Research Report: Business, Product Surface, and the Editor Gap

## How Trupeer Makes Money

Trupeer sells a hybrid **seat + AI-credit + enterprise-tier SaaS subscription** that turns raw software screen recordings into studio product videos and step-by-step written documentation [1][2][3]. Individual users enter through a 10-day free trial (1,000 AI credits, 5-minute recording cap) driven by a free Chrome extension (~20,000 users) and free SEO utility tools, then convert to **Pro** ($49/mo or $40/mo annual; 1 seat, 2,000 credits/mo) for watermark-free video/doc exports [2][4][5]. ACV jumps sharply at **Scale** ($249/mo or $199/mo annual; 3 seats, 10,000 credits/mo), which unlocks translation, full brand kits, version history, and the screenshot editor, and culminates in custom **Enterprise** contracts (plus a $150/mo Knowledge Base add-on and $4/100-credit top-ups) monetizing SAML SSO/SCIM, approval workflows, content health checks, and automated PII Smart Blur [2][6].

---

## 1. What Trupeer Is

**Core promise & end-to-end flow.** Trupeer (`trupeer.ai`) pitches *"AI Screen Recorder: Record rough. Publish polished"* with *"No editing needed"* [7][8]. Users capture a browser tab, app window, or desktop via the Trupeer Chrome extension (built on open-source *Screenity* roots) or upload a video [1][9]. Vision and language models detect clicks and UI changes, strip filler words, rewrite scripts, and generate two synchronized outputs from one capture: a narrated video and a structured step-by-step document (SOP/guide) [1][10].

**Key features:**
- **Video:** Auto-zoom on clicks, transcript-based editing, chapters, 120+ AI voices, AI avatars (*Trupeer Faces*), and captioned MP4 exports [1][2][11].
- **Docs & Knowledge Base:** H1–H6 guides with extracted screenshots, *AI Doc Writer*, *Trupeer Skills* (parallel templates turning one recording into an onboarding video, SOP, PRD, and FAQ simultaneously), shared pages with timed comments, and an AI-searchable hosted Knowledge Base [10][11][12][13].
- **Localization & branding:** 1-click translation across 50–100+ languages (tier-dependent), Brand Kits (logos, themes, doc fonts, glossaries, custom pronunciations), and brand-mirroring from reference docs [2][10][12].
- **Exports, embeds & security:** Exports to MP4, PDF, Word (DOC), and Markdown; embeds in Notion, Confluence, Zendesk, Intercom, and Mintlify [1][14][15]. Certified **SOC 2 Type II** and **ISO 27001**, GDPR-aligned (AES-256 at rest, TLS 1.3 in transit, SAML SSO, SCIM) [16].

**Company facts:**
- **Founded:** Early 2024; launched on Product Hunt Sept 7, 2024 (#1 Product of the Day) [11][17].
- **Founders:** **Shivali Goyal** (CEO; former BCG transformation leader) and **Pritish Gupta** (co-founder; startup growth/tech) [18].
- **HQ & Team:** Bengaluru, Karnataka, India; ~30–50 employees [17][19].
- **Funding & Investors:** ~$3.1M total — $3M Seed (July 2025) led by **RTP Global**, with **Salesforce Ventures** (following a win/grant at Salesforce AI Pitchfield) and 20+ Fortune 500 CIO/CTO angels [17][18][20].
- **Traction:** 10,000+ teams worldwide [18].

---

## 2. Customers and Use Cases

**Buyers:** Startups to Fortune 500 enterprises across **Customer Success (CS), IT, Learning & Development (L&D), Solutions Consulting / Professional Services, Product, and Sales Enablement** [10][18]. **Inference:** Trupeer's buyer is an *operational B2B enablement* team, not a public editorial or blog publisher.

**Primary jobs-to-be-done:**
- **Customer onboarding & implementation:** Turning setup calls/demos into reusable client onboarding videos + configuration guides [10].
- **Internal training & SOPs:** Converting workflows into formal employee manuals, ERP rollouts, and compliance docs [10][21].
- **Help-center & KB articles:** Publishing searchable how-tos embedded in Zendesk/Intercom or Trupeer's KB [1][10].
- **Product demos, release notes & sales enablement:** Recording staging builds once to output changelogs, release videos, and rep training [5][22].

**Named customers & outcomes:**
- **Genpact:** 500+ training collaterals/SOPs across 5 languages in 3 months vs. 12 (**75% faster**) for a 140,000-employee rollout [21].
- **Zuora:** Started in Zuora University (Head of Enterprise AI sponsor) and expanded organically to 7–8 internal functions [23].
- **LambdaTest:** Automated global sales training across 120+ team members [22].
- **Other logos & proof:** **Morgan Stanley, Glean, Gainsight** [10]; **Siigo**/enterprise deployments report 1,200+ hours saved and 300+ videos across 25+ regions [23]. David Greene (RVP Solutions Consulting): *"Trupeer has helped us stop rebuilding from scratch every time something changes"* [10].

---

## 3. Business Model & Acquisition

### Pricing Tiers (~20% annual discount) [2][6][12]

| Tier | Mo / Annual | Seats & Credits | Max Rec. | Key Unlocks |
| :--- | :--- | :--- | :--- | :--- |
| **Free Trial** | $0 (10-day) | 1 user; 1,000 trial credits (0 ongoing) | 5 min | Chrome ext., AI video + doc gen, public share/embed; post-trial view/edit existing |
| **Pro** | $49 / $40 | 1 seat; 2,000 credits/mo | 10 min | No watermark, PDF/DOC/Markdown export, MP4+captions, video editor, Skills, AI rewrite, auto annotations |
| **Scale** | $249 / $199 | 3 seats; 10,000 credits/mo | 15 min | Translation, multi-lang pages, **Screenshot Editor**, **Version History**, full Brand Kit (glossary), 1 voice + 1 avatar clone, analytics, AI cross-search |
| **Enterprise** | Custom | Custom seats & credits | 3 hrs | Bulk 100+ lang translation, merge recordings, multi-workspace, KB + custom domain/white-label, approvals, **Content Health Checks**, **Auto Smart Blur (PII)**, SAML SSO/SCIM, audit logs |

- **Credit math:** 100 credits/min for AI video generation, 100/min for translation, +50/min for avatars; sharing/exporting existing assets costs 0 credits [12]. Pro's 2,000 credits equal ~20 video minutes/month. Top-ups cost **$4/100 credits**; Knowledge Base add-on costs **$150/mo** ($120/mo annual) [2][6].

**Acquisition (PLG + Enterprise):**
- **Chrome Web Store:** ~20,000 users, 4.8/5 rating (40 ratings) [4][9].
- **Product Hunt:** 4 launches — main launch (#1 PoTD, Sept 2024), *Trupeer Faces* (#3, Feb 2025), *Knowledge Base with AI Search* (#5, Oct 2025), *AI Doc Writer* (Feb 2026) [11].
- **SEO & free tools:** Competitor `/compare/` pages, workflow SOP templates, and standalone free utilities (AI screenshot generator, release note builder, AI image blur/redaction tool) [5][24].
- **Enterprise motion:** CIO/CTO angel network, Salesforce ecosystem, and land-and-expand inside accounts like Zuora [18][23].

---

## 4. Product Surface Relevant to This App

Trupeer **already produces written documents** from recordings via the **Document Tab** in `app.trupeer.ai` and its Feb 2026 *AI Doc Writer* launch [11][25][26].

- **Workspace layout:** Top tabs toggle **Video** vs. **Document** modes. Document mode uses a left sidebar (step blocks, templates, brand mirroring), central rich-text H1–H6 guide with inline screenshots, and right inspector (screenshot swapper, translation, export) [25]. Trupeer's own docs run on Mintlify (`docs.trupeer.ai` / `trupeer.mintlify.app`) [15].
- **Screenshots & annotations:** Vision AI extracts one screenshot per click/action [14][26]. A **Screenshot Picker** swaps frames without re-recording [1][14]. Editing supports crop, highlights, text callouts, step markers, and manual or automatic **Smart Blur** for PII (names, emails, IPs, passwords) [14][27][28].
- **Exports & governance:** Static **PDF, Word, and Markdown** exports; live embeds in **Notion, Confluence, Zendesk, Intercom, and Mintlify** [14][15]. **Doc Version History** (timestamped 1-click revert) and the **Screenshot Editor** are gated at **Scale ($249/mo)**; **Auto Smart Blur**, **approvals**, and **Content Health Checks** are gated at **Enterprise** [2][5][28].

**Key distinction (inference):** Trupeer's editor is *recording-first* (linear click-step derivatives of videos). It is not a *markdown-first* technical authoring tool built for dense prose, code/log payloads, multi-screenshot runbooks, or tall full-page audits—the exact three sample docs in the take-home.

---

## 5. Design Language

*Note: Exact CSS tokens were not directly inspected; descriptions synthesize published site/product analyses, with app-design guidance marked **inference**.*

- **Palette:** Clean B2B SaaS light surfaces (white/soft gray) paired with deep slate/obsidian dark containers and electric indigo/purple-violet primary accents for CTAs, active states, and AI badges; sparse mint/amber accents for status indicators [7][29].
- **Typography:** Geometric/neo-grotesque sans-serif (Inter / Plus Jakarta Sans / SF Pro style)—tightly tracked bold headings over muted slate body text for scannability [7][29].
- **Tone & copy:** Direct, utilitarian, zero-fluff (*"Record rough. Publish polished"*, *"No editing needed"*) paired with enterprise trust cues (SOC 2 / ISO 27001 badges, *"Get Started"* + *"Book a Demo"* CTAs) [7][8][16].
- **Visual & UI chrome:** Live product UI mockups rather than editorial illustrations; rounded modular cards, crisp subtle borders, and a three-pane productivity workspace (sidebar | canvas | right properties panel) [7][25][29].
- **Guidance for the take-home (inference):** Drop blog/editorial cues (serif body fonts, airy magazine margins, hero cover art). Build a crisp, high-density **operational tool**: sans-serif UI + monospace for markdown/logs, neutral slate three-pane layout (outline/versions | markdown + inline image canvas | annotation/export inspector), restrained electric indigo-violet focus accents, and explicit status badges (redacted, versioned, print-ready).

---

## 6. Competitors and Positioning

Trupeer owns the **all-in-one AI video + written doc from screen recordings** niche, differentiating on dual output, localization, and enterprise compliance [24][30].

| Competitor | Core Focus | Trupeer Differentiation |
| :--- | :--- | :--- |
| **Clueso** | Direct rival: enterprise tutorial video + doc hubs with multi-track timelines [30] | Trupeer pushes parallel *Skills*, lower entry price, and built-in KB; Clueso attacks Trupeer on credit caps and fine-grained edit/update control [12][30]. |
| **Guidde** | Direct rival: fast click-by-click slideshow guides + AI voiceover for internal how-tos [30] | Trupeer offers deeper video polish (auto-zoom, avatars), 65–100+ language translation, and enterprise KB/PII controls [2][24]. |
| **Scribe / Tango** | Text + annotated screenshot SOPs only (no video) [24][30] | Trupeer outputs narrated video + written doc together; Scribe leads in pure compliance SOP governance and PII redaction [24][30]. |
| **Loom** | Raw async human video messaging ("watch once") [24][30] | Trupeer builds polished, updatable, translated, searchable documentation rather than disposable clips [24][30]. |
| **Synthesia** | Script-to-AI-avatar presenter videos [24] | Trupeer is software-workflow-first (clicks, auto-zoom, step docs) rather than talking-head slides [24]. |
| **Supademo / Arcade / Storylane** | Clickable HTML/sandbox interactive demos for GTM/sales [24] | Trupeer targets post-sale onboarding, L&D, support, and SOPs rather than interactive sales click-throughs [24]. |
| **Document360** | Standalone enterprise Markdown/rich-text knowledge base [24] | Trupeer automates creation from recordings, whereas Document360 wins on manual Markdown authoring and deep doc-repo governance [24]. |

---

## 7. Customer Pain and Reviews

**Scores:** **G2:** 4.7–4.8/5 (~69–70 reviews) [31]; **Chrome Web Store:** 4.8/5 (~20k users, 40 ratings) [4][9]; **Product Hunt:** 4.4/5 [11]; **Trustpilot:** ~3.3–3.5/5 (2 reviews) [31]; **Capterra:** unranked placeholder profile [31].

**What users love:** Turns rough captures into studio demos fast ("90% less manual editing"), clean auto-zoom, natural AI voices, plug-and-play UX, and simultaneous companion screenshot guides [9][32].

**Recurring complaints (directly relevant here):**
1. **Last-mile editing rigidity:** Great 80% one-shot automation, but frustrating when manually tweaking misaligned zooms, specific steps, or visual details without regenerating [32][33].
2. **AI cleanup fatigue & doc drift:** Generated SOPs still require human verification; UI changes and uncaptured business logic cause accuracy and template drift [28][33].
3. **Paywalled redaction & manual blur friction:** Auto PII **Smart Blur** requires Enterprise, and manual overrides on dense dashboards take extra effort [2][28].
4. **PDF/Markdown export quirks:** Image sizing, callouts, and margins can shift on export, requiring manual post-export cleanup [28].
5. **Fast-depleting credits & tier cliff:** Pro's 2,000 credits burn fast during revisions, and jumping to Scale ($249/mo) for Screenshot Editor or Version History feels steep [2][33].
6. **Chrome-only capture dependency:** Limits desktop-native apps and engineering workflows (logs, terminals, staging configs) unless uploading files manually [28][33].

---

## 8. The Gap & Ranked Feature Ideas

### Where This App Fits (**inference**)

Trupeer excels at **capture-first, video-led walkthroughs** for happy-path UIs. Yet the take-home's three sample docs—an **SSO onboarding guide (3 screenshots)**, a **long webhook delivery runbook (4K log screenshot)**, and a **checkout visual audit (very tall full-page screenshot)**—expose an underserved adjacent job: **markdown-first operational documentation for technical CS, Solutions Engineering, DevRel, and QA/Product teams**.

These docs break recording-first pipelines: they mix structured Markdown, tables, code, and dense static captures (4K logs, full-page audits) [28][33]; require **precision non-destructive edits** (exact crops/callouts, reversible secret redaction) without burning AI credits or paying $249+/mo [2][28][32]; and ship externally as **client-ready PDFs** where bad page splits, illegible 4K scales, or leaked tokens are deal-breakers [28].

### Ranked Feature Ideas (Highest Customer Value First)

1. **Print-Aware PDF Pagination for Tall & 4K Screenshots** *(Inference grounded in [28])*
   - *Why:* Reviewers report PDF image-sizing and margin shifts [28]. Naive PDF export shrinks a tall checkout audit to illegibility or slices a 4K webhook log mid-callout. Smart print scaling, optional tall-image page slicing (preserving annotation groups), and live page-break preview directly solve the hardest failure mode in Trupeer's sample docs.
2. **Non-Destructive Precision Screenshot Editor + Zoom Loupe** *(Inference grounded in [2][32][33])*
   - *Why:* Last-mile editing rigidity is Trupeer's #1 G2 complaint [32][33], and its screenshot editor is Scale-gated ($249/mo) [2]. Storing shapes, text, arrows, blur, and crop as reversible vector metadata—plus a magnified crop/loupe callout for tiny 4K log lines—delivers lossless re-editability without re-capturing.
3. **One-Click Local PII / Secret Redaction Suggestions (Client-Side OCR + Regex)** *(Inference grounded in [2][16][28])*
   - *Why:* Trupeer sells to SOC 2 enterprises (Morgan Stanley, Genpact, Zuora) [10][16] but gates auto Smart Blur behind Enterprise [2][28]. Auto-flagging emails, API keys, JWTs, IPs, and webhook secrets inside screenshots as toggleable non-destructive blur boxes delivers immediate security value.
4. **In-Place Screenshot Swap Preserving Annotations + Version History** *(Inference grounded in [2][10][28][33])*
   - *Why:* Customers buy Trupeer to *"stop rebuilding from scratch every time something changes"* [10] yet complain about UI-drift cleanup [28][33]. Swapping an outdated SSO screenshot while retaining/nudging existing callouts and blur boxes—backed by diffable **version history** (Scale-gated at $249/mo [2])—solves doc maintenance.
5. **Auto-Numbered Step Pins Linked to Markdown Headings** *(Inference grounded in [1][14][25])*
   - *Why:* Trupeer's mental model couples numbered steps with annotated screenshots [14][25]. Syncing numbered canvas pins (`①`, `②`, `③`) with Markdown step headings eliminates numbering drift in SSO onboarding guides and visual audits.
6. **Lightweight PDF Brand Kit (Logo, Accent Color, Header/Footer Metadata)** *(Inference grounded in [2][12][28])*
   - *Why:* Brand consistency and template drift drive Scale upgrades [2][12][28]. A simple logo, brand accent for callouts, and PDF page footers (doc title, version, date) turn internal Markdown into client-ready deliverables.
7. **Inline Mermaid / AI-Assisted Flow Diagrams** *(Inference grounded in [10][13])*
   - *Why:* Technical runbooks (SAML SSO handshakes, webhook retries) require system-state diagrams screenshots cannot show. Editable vector Mermaid blocks (optionally AI-drafted from prose) that render crisply to PDF bridge UI steps and backend architecture.

---

## Sources

[1] Trupeer.ai — Product & Feature Overview: https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQG9Ea-VUi1zwsK67tjRPxLspmJ-zvvheS6w_1Iaz-sDc9oJ2FnnIoNoPM0uxE3rITYTQhwApMhQ9HhDR6KZ00x17Cag8D1XhxH5z0bpbPspi2o_AUjdu4VMaPE=  
[2] Trupeer.ai — Pricing Tiers & Feature Matrix: https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQHA9Fjrzd-DbP1DLERxWfT1OthI6ltvKQjVj0RjTzPdnz2pp8DqA7h_7nNHv3YYa7oKmdLheNOBKfoTntowwXKwaCY67WSlqb9VpAflCfFwz2Okdn0=  
[3] Trupeer.ai — Credit Pricing Overview: https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQH7Qapbsy10OycS1FylhFgpRp_Yb-KX07POfEht765QVu6IJgC1HNpdPWkdgGEt6Z0LYhAwkpgXw6AVJG8oxwmQTYiL_56YqrAz6h0rNpmiKUqyXMTlTySZVROMXV896l05-7QkFUipELDAVwKE1N0zi0dUY_2PrA4=  
[4] Chrome Web Store — Trupeer Extension Metrics: https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQGnO1vT1oYhKm_iPuMwffFemGkIrkZIfC2N2UD-3Xe4-YGmW4Mul0vImYK2R4ekKMXn3VWyoBkrSQJ-Ln5arLJHALFSLLUNnSAlfPDHQTQac2jz2KK8LRr4I_l05ijquwViR-cMDdTWXvMgbOkxDJDYEexXSKliGVCzXhwy0MUHIALVShs4bqb4ajmRhDilPP_xm4B4wSdIATHbAP4FhA==  
[5] Trupeer.ai — Free Tools, Version History & Release Kits: https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQGpTOi531Vem1LN2YhyS0urnZjPqkLR_5hUgIKc_kC9IU0lMVRrVgKpD_NCApAlysXrZuji1uRwCu4tPO2WFtXUx0mePjZn0MwpVlKzEStpZGcYeAlXwRtcaRRoP0B8JuHDtnuM8Tk= ; https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQHhFts-U1XPwtp1fxZ--qWqiGdOui-4J94HFjcPyR1GSma9m9lL2lPAHLBPb5tAYtKDQ17Rsb6SAQK-ryV1gH2H3DqfvmUZPVBcLEBCRrN0ydTWPpAdLxiaigutL1UdQgX4IlTaU6SBTQ==  
[6] Trupeer.ai — Post-Trial & KB Add-on: https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQFQdaNb5IWeivOGhBHhj90_HEY6JrAthIHPV5P2EsbDvrYgcmWsdkcG92IJj18MTEZuPisEwdO0JnSCULsGiIHeOZbRGyr1rf35bxCCZtIVK-GdaZu4_8-3oJsktjm9  
[7] Trupeer.ai — Homepage Hero: https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQHivM8BCCbTfXnCe1OjB_dpVyVBitdrWukIPS-3x97u4-PWDwQ9cnFo8WYdpAj7oofnXHUbdyvMeozLzHHYKylhSbPzy82UYT0GIf3tUhdgC00sbNtiaszYZaBNFgMtBY6TbO5z_g==  
[8] Trupeer.ai — "No Editing Needed": https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQHkSi-txbNat9RR3vRaPYxBYM6WpRotvd-ZjQFAQWiXDd4mRHbsGe_MiVuCrqAqyXYNIDIY04gmyhjD4qdr-pRY_37I4jYRINi_hzF_KG0Zt2zeQUI5cMPuCssXZJq7Nw==  
[9] Chrome Web Store — Extension & Screenity Base: https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQGEMBj9pKkL6umuKUtyA-N3WN4Mj_XGX3uAgy0pq8vecx_zyjUKhknLww2Q_Lbx9OstimdYzQeF36jHjn_HEujQpGvzorrdPwMG_VGsRiXKkmJJ3Y92TaAvjzdgrIFwzrL42c3AZSPpPAEcGK0FEBn36b0jTzAAoof194_6cginRD-COj3c1zN8cZSfE120n2bdTDoh2pwtZ8HU-lZk-P0= ; https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQG1f4FxLRch3mN0L1kTfwZtfCGrgpgY5qrm2_gBN1idP8PLrHXLIztQ-Xg5FI2k3-umdyEbt2f-dHJ_vvC-KnxnohkLeeWxtYljDCJJ-RNiKuty4BdoYEUS-uJg4cp9_9aL7XxsaQvwMZoT4k6FDS5yeroKCwaKS5YWKYOpDCopqMZFly3q-NAJeShvZHRcZfgxYONKLvugZbztZ0H5  
[10] Trupeer.ai — Customers, Testimonials & Onboarding: https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQHQAymhh6p2O5RpR3Bca4xuKMF4qGkn1c7kwXaLXtsVK-vWqmgX1UREDwgoSSB1ZPHmzKFbWCihwRuDf3stD5CxiOdKclH2c2wKNlQF7vkuHTbh6B4xhxGpTS3FpGc= ; https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQETqnc7RJqtDLjbofDdJlJ-UF7e7BOgmH6zucuhEsZih7jk2ChTTwCTRshZ5vPHtgQdGCibyXN_KuZfBvJH8wQmlOHrlSnPa27QzlVmVyBPw6OmXlDt8IwSphuPfCl9-xzWH1algt9VTq3c4Do6gwUo3YTc2fs6N4oS7SSjJSfmCvdPUg== ; https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQGWAATsZUmXXT2M7bVRHN3rNVj7nCQIWfh8zq6BC7qCxchMm5hui_wwUUc0o1W4xtgfE4Djz3VfcfP2YagNTx_i-Ga9XxEL1IjakRDGClyFEXaaKL3FVG4=  
[11] Product Hunt — Trupeer Launches: https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQGRSzLFSGK3dK_rV35Sb9djEkPhkLyEF-dZYYKwrhwGda6-fjQW1iSTim9WFc0hOkL2pdyQsgTZg_I6mqfmYn5mtojXXYWyRIJkou6Rl-dwpZdUWzJNOXukfhbtzWZjs59-hg==  
[12] Trupeer.ai — Credits, Skills & Brand Kit: https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQHls-WTyDyeZ9rdxr47Vm92R7xBe_6dZXGuFzZ_8Tn00D6QlwVNBiohh7ew6hVm5mVZwaNO4FW1JFIsggLf0bEJIFpBLULca2xz6IJRt54P28HleDdk-gph3zzbaNQfYqRRuuXZO1sxElOJGWZRhE1dFavYsd70 ; https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQHvjyL0xkl1j32OMhO6j2I3E0haqBQTgIJzT8d_LWTrK6y9z_7D190MEO0NkeZX1F1lEW-fQ3WNoQ16AQ9XWetE94eAAQGgDddpmfVENQbMG_gpTuUF8qSlpznLyQ== ; https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQGS4nkOQnkRbM2fDgMpJgOWI1uxj038wTOdZQlmVZmuLaSiKx-tXpXn-zC2KdriJeyMkLObCCcPNITy6AZ0U7vHhQWAxi-I_W-G-qgsHEMBxOQ71WCeIDksYYM-U971N60=  
[13] Trupeer.ai — Shared Pages: https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQEwlK-UQNvLo21oLZZuI2STWVU31V9koFRQV7XsrG1MkaEqjYKmcj6sMWkuCIjs3CMZFEWbEPqxh2INw9mpy17-uC3jn4O6xukYSIg3sbEvpm1OBioBt78sV32sH0kgHcfduQ==  
[14] Trupeer.ai — Doc Editor, Exports & Embeds: https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQFg97o--J8Fs2VRXWsHobd0tzdzfpCoIqrTv645idd7kxDkkhT2OIBTmXIJa4HWN8Cw8cfcwuJq_-ACXF7oU-O1dDJKlafaOmTAnb5gWLMY3p42u618jGckJOvGRYERuUXGmDkaIEy0qLEI1t32Y14Y56QqmQI30U1BcUgK8NWbAp6f_LXed8Yw3VS5 ; https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQE7eKSMJDFUrDxeyArpNaZkc6gupjxrHC9MdCbxjNWBPBt1yRkz0YHffPEh_sO7zc6jzN4to4F7dTOY7BrgnoCd40JtoE7z-cPjdDiuLZnSXQ7dehCceS6MgfY=  
[15] Mintlify — Trupeer Docs Hosting: https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQG0--ywXWH4ZsveXDBvvwVogSJxcdJDyCEnu61YhwdxD0upcscXMqw9uAvLxLYDiZpD8FG2VEYg78buKG9VKAerj5O3lmgkYQVuhWr3eigqXMshbFlKttUcRupaCMPsfwaGCdnUaI-ySt_2hTY7JA==  
[16] Trupeer.ai — Security & Compliance: https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQEpbESbxwd2k0S40LmDeM9Cm8SzRE6AFK9XQcBVL3sxehLo5cAGF5Rhfh_OsPbpmF75R2JnAGHcdyNdYB8uvcVR-bitglFP9ej3oZ7Yj_N1HKvjFFl6VkK2aA==  
[17] Tracxn & Entrackr — Founding, HQ, Seed: https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQHGZh9VztWrsMHeCIaONFB06dpzAzxo0hvMe35CImEnmHc56oatRArGw3FHJU5pzlbyeYKX8xF2ioMD0zgQTV_Ldq8icjYmzKiHEyzuOD3ObLTPTx397gbMqYmPhFjwpj-hSihBD-spmoMGi3uY3H0sThgZjSlfVfz3s76EKdy6ZFV0jXZTKeIvZA== ; https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQEDrbW7ryrlp00e9FXx8mqBVAiogIxgXcmIvig80pnO7oQDEivnC4W7VzAfUlYRWzb8NKA5IfeA87RuNngoReiRzH1nBl6t7Dm9hgR8vbrIxi8trQzOxzT-jr7AsQ0J5oilAFg-VU7IzfsDHsd8TW9RdlF9J58qSgx9vCqDuxCbbW3EBw1NFdQISw==  
[18] RTP Global — Seed, Founders & Traction: https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQFwhvCViugX6rorfo8X66geCF8zPKGG8oAO6hAbf9wZqBFFMDxGZvs0lUGyisOtIsVwql3WZMZ5ap5kLimHM-Irg7bKhV00ZjgQblQ__sD52ke3AxN3Udz5uTM_Bdv6i3ZLad-_KNGd8y4= ; https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQHxC13TNyqtZN--2N6w-l_sOHUsGQgZqYQ3mwzdxEhcaqTjGLrr9V9PJMb4rhUQD8rPj3v6KFrt0x3ZqcAbEX2NezMQiyCWgicSYga7ipaWeg4PxV5mlW9D48IE1UVB9pRUK28=  
[19] PitchBook — Team Size: https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQEZ3w8xTB3wYNVAj1pJ69YUAstpkxaDiHiP6xYON11HhAm31Xn42bR0XtqcpAyNSj1AVMsYwWrtrbgQsVLV9arBxqkyFALsR9uZuh-7Yi8t6CY1J5nHGswF1CuWZVdHEaGgD5RycA==  
[20] Salesforce — AI Pitchfield Win: https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQHcBQQx7gDy8q3eA1Xx9g8KK1dK6euTvHd2kgYq47d4d4do9nOVM6zm6x7lTx7t1l1hzgTQysd4tPRYZht8d7k_YooMqGpZ9pnwpP8ELGRW61sBZdGsRBe7l7mBwvjZ_DIb70SLXNtLnz4NLe7_iFnGMvDo8yO3MVXlrY75gLW4AeLd0Iq3L1c1pZIlCwNtktZ9  
[21] Trupeer.ai — Genpact Case Study: https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQGD7PNAoGhPyR7ZAg5fJKwt6lRI9Fo_gw1GM0kZQi35eXVXdeMRte_-VbBhhARizSN243xtsfyRMWunM5K1jlaNtzerWIyO7P03_muo_CdmhTlpekf_fDgGfrbSPAdnRp-kKHupbBV4fVM7up56-i-3TIiKFA==  
[22] Trupeer.ai — LambdaTest Case Study: https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQEAG1RhuWGvTXzb2puEnXlYbVl_FRC4S27xji_DkqUm7LTltb3JG_JCIrr-qKmylmPewkT9aZ9TrXNmDrBNMoxw289skhhMyTay5-XOAa88Scn3Z0u3VrF38--v4LMQp-DQtRn-hixvv6w=  
[23] Trupeer.ai — Zuora & Siigo Metrics: https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQEJvXRTDJ9oIcWlh2rC9rKhsIV0r0nb0cIzkj3wWMpj8FoZxsnee38OQUctUfqFYstl2prZa8kax-Zu7Kqf5UfhBBjPUEcK0Eq4njWjzWib8U5W6A==  
[24] Trupeer.ai — Competitor Comparisons: https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQHA2SOkpluSN97QJRp8TjUvx9vyhZbzDBqlMfKBqllBVwsOCogZCM9j-n3WtHgP-h-K6HZz5pvGRmjRfgDtbxgivC-maiLgdh1BpNojJPPg9YRvR01JejSxmFZnYsyc_haE7-6UWDM= ; https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQGh72Tp6raFI-UG0RHPRL-b0Nj_IVXjsW7e4RxfhhuV_DN_nllMrxlEm7MbiRIhT5xnHHSkdTINzOt9WYxdDx57JL3n6J1ajXI_-cRXb8mwqU_sDBarZw5YMwueQ5q76ETXQttuYFX6RNxuveqA  
[25] Trupeer.ai — App Workspace Layout: https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQFVdEV1Egt42CEyidFbUzoy8F_kzJVG9fpEq6Of6rzaTcXWe1logGwhfEJVgxt-rRv_W5P54UUnrT6yceVERaCD5U2xPEQT6466M6k7fPCM97JO5QFxdR8E2f6miyYG9KXQykNn50HWUdtN7CZR ; https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQHwKelvmqkCT7gKFXzu3O3ApOghHrKb3uLA_m5GZCrzfP6-zvx8WGSI9R0nZX7ghsgSj2c1RgQJSUChyuBxTtENlr4qXItdm4Y6bWa5dWBqv_vPEVbidZ_yWdvgusnE-0G_WbgtAMPlM4HzGd7K8_eIJi0JOpPrSoViBZZj8QwFDyfBswxrzfGF4PDi4CvXEPr294FIpon82fi5W7M8Jpw=  
[26] Product Hunt — AI Doc Writer: https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQGqj4O2mnlQkIA05XCjHLCkvbaWoAvtrv-diPFZ7Tc7DR0qQO0XDh53ByzRNn0hjujptC-OWJaCR8gY6TA92Z02HB-e-BsQAmKjPKPjZp2-SoGpAlxNmguTIAC74CMXOC9t6A==  
[27] Trupeer.ai — Annotations & Smart Blur: https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQE5GgFu0ud_abP9fKCrd0dcBJffbrfl6c05_ol33fpoFn_syxmY5ZH3t1Yj0Zbcoihm7YbAnUnWT6yInSvDRAXcmEOIgXV47ejjJKbhqJRl5x3qraJaCXgp8We01dWiu21eTus= ; https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQHc2HQJKHHQSWnjyKEvGufupI9-g8lNxOY---dfLH9_2KJ8RnsEZ13iCH5vOj-fkwJKEa8TJCj6Prm30daC3qJrdnfdhFfBjngfah71iw2T3pVis9SgYuxz3oBNPfmAWrDYMJ0aSSa79faz_9iBV3-8AHTQvN1U-wM775Y=  
[28] Reviews & Assessments — Smart Blur Paywall, Drift & PDF Quirks: https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQHwaH3bklpCttVt0bRQbnXUtxhUJ1a1USkyOGwAMLo021unQuVJvmRZl44EY0Yl_2CdxWCXdHpVE3_H34z5RmIj-ZjOjfVfJKjiIvPG2kBVKzEl-_pIiSUAaSXNqDHbB0k= ; https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQH0DfnWUJc6ArqdvuiT3hZOF_kwmeqL3rSKGetO6ISjok2-HJxECUN4WPeWoUaxkMqStL9HPxOXDFAQPZMZXvKyt46HptjOCVNnJ2pL5jTvWNmP5_XDgY-yrVnjjAgMge146xfFuWoRlkllM6gAsviZgCQ3aOmy8NeFOtmT1psuPqkfhXpnKsBG2TQxKGpdZjvW4CC2tiyxJwv482102V8= ; https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQFVL31U3dpyu5osz58M4DzF9Vm1szM-85Bj8GlOiLHUYNgGe324aYKjmkzMNrkEg1ybob8WpWOiaebKX6WGIwK7AiiymeJi2pll68jgcdw9QonGeJXTzHDF3WXEAQ_7IaY=  
[29] Trupeer.ai & Rumours Media — Brand Palette & UI: https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQHIb8Qa-rXVfLg6Sqdu5Ew8UoPmIc2nGA-HiyYOvPEaWkS4eRMG2ddxqeWn-Cs4unPILpUf5vRL3ys7borgIA_HKWljJUCYXo5VbduXgdgPpjoCA3Az ; https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQG4iZbOxDGv3W64MMjxuwqsgnmV3Yq0JnqMVvkd6NEqu7N60xLuarqHaWUE_2OF7r3Ngj0bRtYjzW-kkGE5QFFygXFKre_PIYhiZITD1opibVAkJvtICRUPQew6FmTSUg==  
[30] Clueso & Zenious — Competitive Positioning: https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQFsvnNbl22CVJ8nfdB4TaATeSK51D0DQsFkJZr2egeuBaLbhrZ0x9fptchZpuM5Jp6tO_K6f8aVbmimfBe47RlB74zaGQvtr2hOx10woHNPfUtVBTgCkkTnyW6Me3sYioylpH-T1pwk3uuGzA3R ; https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQHvQUjFuCBCw7b1ewtguFcrg5tO0HN7-H5nJrMO_r03MTq7HjDvImJC92MDI3vtB44VeCOqIcCtCbA4B4Vrs-GDoXS5NJ6745xdcTUvDJ5RUjWaGDKUhN7SRfUWqONmdBj4MyarAK2hmHwTtB_MiQ==  
[31] G2, Trustpilot & Capterra — Scores: https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQELpdmCSkzNgZLoea8-GixE_8Up2QuO9Ja3w3gwvjyjBwMHFtFNWv5q8Ej0rXk6UdnOmUp0rO8l6mn2vigMZZsuFABGE-J6aaZ7KVoNMYFTv8gAw8fglw89NJDwp0KPNQCb ; https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQFLs4tXv1zzcPKxDLoacal_vWTARowRzDbNAug9Q7cfxBVx7h8Pb25-expoy6QqQ0oNgzbOwhM4rUMzTerWNFEr7xWOJT1ukvKTw6geuuVH4X7SwesSXWongqmB_quqG2NbxENqKA== ; https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQE2KvGmWrIAa6Q4cXHypzXytLm59WTtw4g1iz7Z-LQX0Lv-XPImnmVvI393ZT5fZtjEERvxgq9o6Dc8jV_X2p8BjSFwYpOo55p8XoGsIEvrRcSfVtsq1HA-YvXoTmtc1cKJP5xiVh2RiUoh9us2  
[32] G2 — Trupeer Likes & Dislikes: https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQHf8wl3P1hIclS_HuH_27nBNlXdFDf6BbmakLT8PFaNExfnQc1cc21jDkAL3yR-16c8EmJAnTk2zPJDWLlu-olFOMjAm6QXIz-2x8y3BhSkJgFGpeeDDMnSYc-KN-Hr-UvI ; https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQFHP1bKi-UwrnJ357PuMdn6yp-A0eXe0kg1pvNx15V72oFhN8EQadZEZfgP_kG2DaAnUGLnMs-4lEUf26Jay1DPlnoHlrzo4D2LBi--rrwPd3nb00wFUkEb  
[33] G2, Trainn & DroidCrunch — Editing, Credits & Chrome Limits: https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQGUstqZwThEqL-BjraThEMWplXzmajOM2b1ZlviCbAv-h6ubs0tLFBATPap9wKztxWMdjbD9QMGrlaHgWJaQm0yv_DHBAi80SSGK_Sl3WEKBSy3E2S7_6y74oKigCvQ46__tfkHXMf1iDP_YM6TJmVMMj7rjitscno= ; https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQEfvpdYk7FHXu8VBQw9NfqhJRKdtHVglE1fs5qFPPHqnNmNISXGacdVUu3_eFVt5ayjGPNuGfQV8ATKX8AfvNmu2QBmS_fUIipd8yvRqwH3Z8jRlVZnlD8r3HrW1g== ; https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQHIEU91kE-8a_VYYuHlUFJUlexNV7RcnWG-78V3tJst4Ipu4lUSQ-GL1PzvgyHzN2o4JhrB_rqt2jwRHAzW6GHODqalvt6oqOCd9d-m-jmDx0EHS9jd3KayYBjAcR37qg==
