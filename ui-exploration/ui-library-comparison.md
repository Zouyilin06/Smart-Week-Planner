# Smart Week Planner — UI Library & Design System Comparison

> **Baseline Reference**: `Zouyilin06/Smart-Week-Planner` (branch `redesigned-ui`, commit `62bf8e4`)  
> **Seed Reference**: [`shadcn/ui`](https://github.com/shadcn-ui/ui)  
> **Scope**: **28 curated UI libraries, registries, AI-chat kits, and calendar engines** across **4 categories**  
> **Quick Navigation**: [Interactive Comparison Gallery (`./index.html`)](./index.html) · [Prototype A: Cal.com / Linear Precision](./prototypes/cal-linear-precision/index.html) · [Prototype B: Cupertino Glass & Tactile Bento](./prototypes/cupertino-glass-bento/index.html) · [Prototype C: Swiss Editorial & Neutral Paper](./prototypes/swiss-editorial-paper/index.html) · [Prototype D: Expressive Themeable Studio](./prototypes/daisyui-themeable-studio/index.html)

---

## Table of Contents

1. [Executive Summary & Baseline Benchmark (`redesigned-ui`)](#1-executive-summary--baseline-benchmark-redesigned-ui)
2. [Curated Resource Directory (28 Verified Resources Beyond `shadcn/ui`)](#2-curated-resource-directory-28-verified-resources-beyond-shadcnui)
   - [2.1 Category 1: Shadcn-Compatible Registries & Micro-Interaction Kits (7)](#21-category-1-shadcn-compatible-registries--micro-interaction-kits-7)
   - [2.2 Category 2: AI-Chat & Agentic UI Kits (5)](#22-category-2-ai-chat--agentic-ui-kits-5)
   - [2.3 Category 3: Independent React / Web Design Systems & Headless Primitives (10)](#23-category-3-independent-react--web-design-systems--headless-primitives-10)
   - [2.4 Category 4: Calendar / Scheduling UI References & Date Kits (6)](#24-category-4-calendar--scheduling-ui-references--date-kits-6)
3. [Side-by-Side 28-Row Suitability Matrix](#3-side-by-side-28-row-suitability-matrix)
4. [CDN & Standalone HTML Viability Guide](#4-cdn--standalone-html-viability-guide)
5. [Edge Cases, Licensing Traps & Visual Anti-Patterns](#5-edge-cases-licensing-traps--visual-anti-patterns)
6. [Contrasting Prototype Mapping & Incremental Adoption Path](#6-contrasting-prototype-mapping--incremental-adoption-path)

---

## 1. Executive Summary & Baseline Benchmark (`redesigned-ui`)

Evaluating design systems beyond [`shadcn/ui`](https://github.com/shadcn-ui/ui) is essential for **Smart Week Planner** because `shadcn/ui` excels at general-purpose SaaS primitives (`Button`, `Dialog`, `Popover`, `Input`), whereas Smart Week Planner combines **two high-density interactive surfaces side by side**:

1. **A spatial 15-minute calendar grid** (`Week`, `Day`, and `Agenda` views with overlapping event clustering, drag/resize handles, category filters, and live KPI metrics).
2. **A stateful natural-language AI scheduling copilot** (`Planner AI` with starter chips, parsing feedback, editable inline event preview cards, and ghost overlays directly on the calendar grid).

To establish an objective benchmark before choosing a visual direction or component architecture, every curated resource is evaluated against the unmodified `redesigned-ui` (`62bf8e4`) baseline.

### Baseline Snapshot (`redesigned-ui` @ `62bf8e4`)

| Dimension | Verified Baseline Implementation |
|---|---|
| **Architecture** | Zero-build vanilla HTML/CSS/ESM PWA (`index.html`, `styles.css`, `app.js`, `server.mjs`, `parser.mjs`, `api/parse.js`, `sw.js`, `manifest.webmanifest`, `icon.svg`). |
| **Aesthetic & Tokens** | **Light (*Organic Calm Studio*)**: `--bg: #f4f7f5`, `--surface: #ffffff`, `--surface-2: #edf3f0`, `--ink: #162320`, `--accent: #216351`, `--coral: #e26d53`, `--line: #dce6e0`, `Inter` sans stack, `@supports (transition-timing-function: linear(0, 1))` spring curves (`styles.css:5-80`).<br>**Dark (*Forest Obsidian*)**: `body.dark` (`--bg: #0e1513`, `--surface: #151f1c`, `--surface-2: #1c2925`, `--ink: #ecf5f1`, `--accent: #38a888`, `--coral: #f08269`). |
| **Shell & Layout** | `1460px` max shell, sticky `.topbar` (`Smart Week Planner`, `#liveGreeting`, `Today`, `Week \| Day \| Agenda` `.view-toggle`, `#openChatBtn`, `#themeBtn`, `#settingsBtn`, `#avatarBtn`), `.controls-bar` (week nav, 7 category filter pills, `.insights-strip` KPI pills `#kpiSummary` & `#kpiNextUp`), desktop split `.workspace-grid` (`minmax(0, 1fr) 375px`), mobile bottom-sheet + iOS `.bottom-nav`. |
| **Calendar Anatomy** | `HOUR_HEIGHT = 56` (`14px` per 15m), dynamic `8`–`20` hour bounds, side-by-side overlap layout, damped-spring drag + 15m bottom resize handle. Seeded week includes 5 events (`Math class`, `Team project`, `Chemistry lab`, `Gym`, `Study session`). 6 semantic event palettes (`mint`, `peach`, `lilac`, `blue`, `rose`, `slate`) with `border-left: 3.5px solid var(--ev-*-bar)` and `9px` radius; AI drafts render as dashed `.event-ghost` (`✦ ... · Preview`). |
| **Planner AI Chatbox** | Sticky right column (`375px` on `>=1060px`, bottom sheet below), `✦` badge, `#chatMessages` with `.starter-chip` prompts, typing dots, inline `.chat-event-card` editor (Title, 7-day pill picker, Start, Duration, Category, Repeat, `Dismiss` / `Add`), and `#chatInput` with `⌘K` focus shortcut. |
| **Service Worker Note** | Root `index.html:315` registers `sw.js` (`CACHE_NAME = 'smart-planner-v4'`). Standalone exploration pages under `ui-exploration/` must **never** register a Service Worker. |

### Key Exploration Opportunities Beyond Baseline

1. **Visual Differentiation**: `redesigned-ui` currently expresses only one sage/obsidian aesthetic. Contrasting systems (1px Linear precision, Cupertino frosted glass + Bento KPIs, Swiss editorial paper, and expressive `daisyUI` `data-theme` presets) reveal how density, hierarchy, and mood affect scheduling clarity.
2. **Richer AI Reasoning & Confirmation UX**: Exploring collapsible `ChainOfThought` parse traces, structured `Tool` diff cards, human-in-the-loop approval sheets, and flat divider-separated assistant turns compared to generic rounded bubbles.
3. **Calendar & Date Primitive Depth**: Evaluating dedicated time-grid engines (`Schedule-X`, `FullCalendar`, `big-calendar`, `ilamy-calendar`, `React Big Calendar`, `TOAST UI Calendar`) and accessible date/splitter primitives (`Ark UI`, `React DayPicker`, `React Aria`) for future feature scaling.

---

## 2. Curated Resource Directory (28 Verified Resources Beyond `shadcn/ui`)

### 2.1 Category 1: Shadcn-Compatible Registries & Micro-Interaction Kits (7)

#### 1. coss ui (formerly Origin UI)
- **Official Site**: https://coss.com/ui
- **GitHub Repo**: https://github.com/cosscom/ui
- **License**: **MIT** (`Copyright (c) 2025 coss.com. Originally Copyright (c) 2025 Origin UI`)
- **Tech Stack**: Base UI + Tailwind CSS v4 (Primitives / Particles / Atoms)
- **Visual Language**: Cal.com minimalist SaaS; crisp opaque `1px` borders + subtle bottom hairline shadows, high-contrast dark mode, clean `tabular-nums` alignment.
- **Component Strengths for Smart Week Planner**: Week-navigation bars, segmented `Week | Day | Agenda` controls, crisp time-grid headers, structured date/time inputs, and compact settings dialogs.

#### 2. Magic UI
- **Official Site**: https://magicui.design
- **GitHub Repo**: https://github.com/magicuidesign/magicui
- **License**: **MIT** (150+ core components; Magic UI Pro paid tier)
- **Tech Stack**: React + TypeScript + Tailwind CSS + Motion
- **Visual Language**: Linear/Vercel marketing sheen; beams, shimmers, bento grids, smooth animated counters.
- **Component Strengths for Smart Week Planner**: `NumberTicker` for KPI focus hours (`Week: 5 events · 7.25h`), `ShimmerButton` for primary "Apply AI Plan" CTA, and `BentoGrid` for gallery/summary cards (avoid heavy glow effects on dense 15m grid blocks).

#### 3. Aceternity UI
- **Official Site**: https://ui.aceternity.com
- **GitHub Repo**: Copy-paste CLI (no single OSS monorepo; proprietary Pro tier)
- **License**: Free tier (100+ copy-paste components) + Commercial **Pro / All-Access** ($169–$1,590) ⚠️
- **Tech Stack**: React + Next.js + Tailwind CSS + Motion
- **Visual Language**: Dark-first dramatic spotlights, 3D card tilt, glowing borders, kinetic hero surfaces.
- **Component Strengths for Smart Week Planner**: Inspiration for dark-mode AI command dock (`FloatingDock`) or Spotlight hero in the Gallery; avoid applying 3D tilt or glowing spotlights onto overlapping calendar blocks.

#### 4. KokonutUI
- **Official Site**: https://kokonutui.com
- **GitHub Repo**: https://github.com/kokonut-labs/kokonutui
- **License**: **MIT**
- **Tech Stack**: React + Tailwind CSS + Motion (shadcn CLI & MCP)
- **Visual Language**: Soft modern SaaS, monochrome/pastel polish, tactile springs, pill composers.
- **Component Strengths for Smart Week Planner**: **`AI Input`** composer, **`Action Search Bar (⌘K)`**, bento/profile cards, and prompt chips — maps 1:1 to Smart Week Planner's AI side panel.

#### 5. Cult UI
- **Official Site**: https://cult-ui.com
- **GitHub Repo**: https://github.com/nolly-studio/cult-ui
- **License**: **MIT**
- **Tech Stack**: React + Tailwind CSS + Motion (namespaced shadcn registry)
- **Visual Language**: Indie design-engineer tactile depth, soft paper/card textures, compact micro-docks.
- **Component Strengths for Smart Week Planner**: `Expandable Dock` for floating mobile view switchers, tactile texture cards, and AI SDK agent prompt patterns.

#### 6. Animate UI
- **Official Site**: https://animate-ui.com
- **GitHub Repo**: https://github.com/imskyleen/animate-ui
- **License**: **MIT + Commons Clause** ⚠️ *(free inside end-user apps/sites; prohibits selling/redistributing the library or components as a competing pack)*
- **Tech Stack**: React + Tailwind CSS + Motion
- **Visual Language**: Fluid spring transitions & animated vector iconography.
- **Component Strengths for Smart Week Planner**: Spring-animated sliding `Tabs` indicator (`Week | Day | Agenda`), animated sun/moon theme icons, and smooth accordion disclosures.

#### 7. Shadcnblocks
- **Official Site**: https://shadcnblocks.com
- **GitHub Repo**: Registry CLI (`@shadcnblocks/...`)
- **License**: Free basic catalog + Commercial **Pro / Premium / Elite** registry license ⚠️
- **Tech Stack**: React + Tailwind CSS + `shadcn/ui`
- **Visual Language**: Standard clean `shadcn/ui` SaaS blocks at full-page composition scale.
- **Component Strengths for Smart Week Planner**: Full dashboard shells, sidebar skeletons, and timeline/agenda block scaffolding.

---

### 2.2 Category 2: AI-Chat & Agentic UI Kits (5)

#### 8. assistant-ui
- **Official Site**: https://www.assistant-ui.com
- **GitHub Repo**: https://github.com/assistant-ui/assistant-ui
- **License**: **MIT**
- **Tech Stack**: React + TypeScript + Tailwind CSS + Radix/Base UI
- **Visual Language**: Crisp ChatGPT/Claude-grade neutral typography, flat divider-friendly turns (zero visual clutter).
- **Component Strengths for Smart Week Planner**: Composable `Thread`, `Message`, `Composer`, `ActionBar` (copy/edit/retry), generative tool-call event cards, and rock-solid auto-scroll containers.

#### 9. Vercel AI Elements
- **Official Site**: https://ai-sdk.dev/elements
- **GitHub Repo**: https://github.com/vercel/ai-elements
- **License**: **Apache 2.0**
- **Tech Stack**: React + `shadcn/ui` + Tailwind CSS + Vercel AI SDK
- **Visual Language**: Geist-inspired minimal monochrome, high signal-to-noise ratio, crisp monospace metadata.
- **Component Strengths for Smart Week Planner**: `PromptInput`, **`ChainOfThought`** collapsible reasoning trace (*"Parsed Thu 4:15pm · No conflicts"*), **`Tool`** execution diff cards, and structured `Plan` disclosures.

#### 10. Prompt Kit
- **Official Site**: https://www.prompt-kit.com
- **GitHub Repo**: https://github.com/ibelick/prompt-kit
- **License**: **MIT**
- **Tech Stack**: React + Tailwind CSS + `shadcn/ui`
- **Visual Language**: Clean, airy Tailwind LLM blocks with subtle hairline surfaces.
- **Component Strengths for Smart Week Planner**: Modular `PromptInput` (with quick-action pills), `ChatContainer` scroll management, collapsible `ChainOfThought`, and compact `Tool` cards.

#### 11. CopilotKit
- **Official Site**: https://www.copilotkit.ai
- **GitHub Repo**: https://github.com/CopilotKit/CopilotKit
- **License**: **MIT**
- **Tech Stack**: React + TypeScript + **AG-UI** protocol
- **Visual Language**: Structured sidebar/popup copilot with explicit confirmation and state-sync cards.
- **Component Strengths for Smart Week Planner**: `<CopilotSidebar />`, shared frontend/calendar state architecture, and **human-in-the-loop** *Confirm / Adjust / Reject* schedule proposal cards.

#### 12. NLUX
- **Official Site**: https://docs.nlkit.com/nlux
- **GitHub Repo**: https://github.com/nlkitai/nlux
- **License**: **Modified MPL-2.0** ⚠️ *(adds explicit prohibition against AI training datasets and automated code-translation tools)*
- **Tech Stack**: React / Next.js / Vanilla TypeScript & JavaScript
- **Visual Language**: Self-contained drop-in chat widget with persona avatars and clean bubble themes.
- **Component Strengths for Smart Week Planner**: `<AiChat />`, streaming Markdown, and built-in vanilla JS mode (verify legal compatibility before any AI-assisted or commercial derivative work).

---

### 2.3 Category 3: Independent React / Web Design Systems & Headless Primitives (10)

#### 13. HeroUI (formerly NextUI)
- **Official Site**: https://www.heroui.com
- **GitHub Repo**: https://github.com/heroui-inc/heroui
- **License**: **Apache 2.0** core (HeroUI Pro paid)
- **Tech Stack**: React Aria Components + Tailwind CSS v4
- **Visual Language**: Apple-adjacent **glassmorphism**, generous squircle radii (`16px–22px`), electric azure (`#006FEE`) & soft pastel gradients.
- **Component Strengths for Smart Week Planner**: Frosted sticky topbars, tactile event cards, spring-like pill tabs, and translucent popover/modal sheets.

#### 14. Park UI
- **Official Site**: https://park-ui.com
- **GitHub Repo**: https://github.com/chakra-ui/park-ui
- **License**: **MIT**
- **Tech Stack**: Ark UI (`Zag.js`) + Tailwind CSS or Panda CSS
- **Visual Language**: Editorial neutral precision, calm contrast, hairline borders, Swiss grid discipline.
- **Component Strengths for Smart Week Planner**: `SegmentGroup`, `DatePicker`, `Popover`, `Drawer`, and `Tabs` across React, Vue, Solid, and Svelte.

#### 15. Ark UI
- **Official Site**: https://ark-ui.com
- **GitHub Repo**: https://github.com/chakra-ui/ark
- **License**: **MIT**
- **Tech Stack**: Headless `Zag.js` state machines (React, Vue, Solid, Svelte)
- **Visual Language**: Unstyled (bring-your-own CSS or Tailwind; powers Park UI).
- **Component Strengths for Smart Week Planner**: Production-grade `DatePicker`, `SegmentGroup`, **`Splitter`** (ideal for a resizable calendar/AI-chat divider), `Dialog`, and `Select`.

#### 16. Radix Themes
- **Official Site**: https://www.radix-ui.com/themes
- **GitHub Repo**: https://github.com/radix-ui/themes
- **License**: **MIT**
- **Tech Stack**: React + Pre-styled CSS Variables (**Direct CDN CSS** via `@radix-ui/themes@3.3.0/styles.css`)
- **Visual Language**: Linear/WorkOS-grade SaaS density; 12-step color scales (`--gray-1..12`, `--accent-1..12`), balanced radii.
- **Component Strengths for Smart Week Planner**: Zero-effort `.light`/`.dark` token scales, `SegmentedControl`, `Badge`, `Card`, `ScrollArea`, and `Popover`.

#### 17. Base UI
- **Official Site**: https://base-ui.com
- **GitHub Repo**: https://github.com/mui/base-ui
- **License**: **MIT**
- **Tech Stack**: Unstyled headless React (maintained by MUI + original Radix authors)
- **Visual Language**: Unstyled foundation (powers `coss ui`).
- **Component Strengths for Smart Week Planner**: Accessible `Popover`, `Dialog`, `Tabs`, `Select`, and `Tooltip` without CSS bundle baggage.

#### 18. Mantine
- **Official Site**: https://mantine.dev
- **GitHub Repo**: https://github.com/mantinedev/mantine
- **License**: **MIT**
- **Tech Stack**: React + CSS Modules + CSS variables
- **Visual Language**: Clean utilitarian product UI, crisp blue/neutral defaults, predictable spacing.
- **Component Strengths for Smart Week Planner**: `@mantine/dates`, `Spotlight` (`⌘K`), `Drawer`, `SegmentedControl`, and `Timeline` (directly suited for Agenda view).

#### 19. React Aria Components
- **Official Site**: https://react-spectrum.adobe.com/react-aria
- **GitHub Repo**: https://github.com/adobe/react-spectrum
- **License**: **Apache 2.0**
- **Tech Stack**: Unstyled Adobe WAI-ARIA + i18n React primitives
- **Visual Language**: Unstyled (powers `HeroUI`).
- **Component Strengths for Smart Week Planner**: Full keyboard-navigable `Calendar`, `RangeCalendar`, `DatePicker`, `GridList`, and `ListBox`.

#### 20. daisyUI
- **Official Site**: https://daisyui.com
- **GitHub Repo**: https://github.com/saadeghi/daisyui
- **License**: **MIT** core (paid templates)
- **Tech Stack**: Semantic Tailwind CSS v4 plugin (**Direct Zero-Build CDN** via `daisyui@5`)
- **Visual Language**: Friendly semantic themes (`nord`, `emerald`, `cupcake`, `night`, `dim`, `dracula`).
- **Component Strengths for Smart Week Planner**: Native **`chat` / `chat-bubble`** primitives, `tabs`, `card`, `badge`, `drawer`, and instant `data-theme` switching.

#### 21. Catalyst (Tailwind Plus)
- **Official Site**: https://tailwindcss.com/plus
- **GitHub Repo**: Commercial repo (private)
- **License**: **Proprietary Commercial License** ⚠️
- **Tech Stack**: React + Headless UI + Tailwind CSS
- **Visual Language**: Refined editorial/British SaaS typography, generous whitespace, subtle hairline rings.
- **Component Strengths for Smart Week Planner**: Architectural reference blueprint for stacked/sidebar app shells, description lists (Event Inspector), and clean divider-based Agenda views.

#### 22. Tremor / Tremor Raw
- **Official Site**: https://tremor.so / https://raw.tremor.so
- **GitHub Repo**: https://github.com/tremorlabs/tremor
- **License**: **Apache 2.0**
- **Tech Stack**: React + Tailwind CSS + Radix UI + Recharts
- **Visual Language**: Crisp BI/analytics density, `tabular-nums`, subtle 1px borders.
- **Component Strengths for Smart Week Planner**: KPI summary strip (`Week: N events · Xh`), category time-allocation tracker bars, and focus-hour sparklines.

---

### 2.4 Category 4: Calendar / Scheduling UI References & Date Kits (6)

#### 23. Schedule-X
- **Official Site**: https://schedule-x.dev
- **GitHub Repo**: https://github.com/schedule-x/schedule-x
- **License**: **MIT** (core & themes)
- **Tech Stack**: JS/TS + Preact core (React/Vue/Svelte/Vanilla + **UMD/CSS CDN**)
- **Visual Language**: Material 3 (`--sx-color-*`) or official **Shadcn (`@schedule-x/theme-shadcn`)**.
- **Component Strengths for Smart Week Planner**: Native Week, Day, Month, and Agenda views, built-in dark mode, drag-and-drop, and event modal plugins.

#### 24. FullCalendar
- **Official Site**: https://fullcalendar.io
- **GitHub Repo**: https://github.com/fullcalendar/fullcalendar
- **License**: **MIT** core (`dayGrid`, `timeGrid`, `list`); **AGPLv3 / Commercial** for Timeline/Resource plugins ⚠️
- **Tech Stack**: JS/TS (React/Vue/Angular/Vanilla + **v6 Global CDN**)
- **Visual Language**: Classic utilitarian grid; highly customizable via `--fc-*` CSS variables.
- **Component Strengths for Smart Week Planner**: `timeGridWeek`, `timeGridDay`, `listWeek` (Agenda), drag-and-drop, 15m snap & resize, and `eventContent` hooks.

#### 25. DayPilot
- **Official Site**: https://www.daypilot.org
- **GitHub Repo**: `npm: daypilot-lite-react` (open-source Lite package)
- **License**: **Apache 2.0** (Lite) / **Commercial** (Pro) ⚠️
- **Tech Stack**: JS/TS / React / Angular / Vue
- **Visual Language**: Classic desktop enterprise scheduler with high-density slot rows.
- **Component Strengths for Smart Week Planner**: Lite Day/Week/Month time grid with drag/resize and duration bars.

#### 26. `lramos33/big-calendar` & `ilamy-calendar`
- **Official Site**: https://github.com/lramos33/big-calendar & https://ilamy.dev
- **GitHub Repo**: https://github.com/lramos33/big-calendar & https://github.com/kcsujeet/ilamy-calendar
- **License**: **MIT**
- **Tech Stack**: Next.js / React + TypeScript + Tailwind CSS + `shadcn/ui`
- **Visual Language**: Modern Tailwind/shadcn time-grid with clean working-hours shading.
- **Component Strengths for Smart Week Planner**: Benchmark layout for `Week | Day | Month | Year | Agenda` switchers, category filters, dark mode, and RFC 5545 recurrence (`ilamy`).

#### 27. React DayPicker
- **Official Site**: https://daypicker.dev
- **GitHub Repo**: https://github.com/gpbl/react-day-picker
- **License**: **MIT**
- **Tech Stack**: React + TypeScript (`date-fns`)
- **Visual Language**: Minimalist accessible calendar/mini-month widget (also powers `shadcn/ui`'s Calendar primitive).
- **Component Strengths for Smart Week Planner**: Mini-month sidebar jump picker, date-range selection, and week-number highlighting.

#### 28. React Big Calendar & TOAST UI Calendar
- **Official Site**: https://jquense.github.io/react-big-calendar & https://ui.toast.com/tui-calendar
- **GitHub Repo**: https://github.com/jquense/react-big-calendar & https://github.com/nhn/tui.calendar
- **License**: **MIT**
- **Tech Stack**: React (`react-big-calendar`) / Framework-agnostic JS (`tui.calendar`)
- **Visual Language**: Classic Outlook/Google Calendar-inspired grid.
- **Component Strengths for Smart Week Planner**: Time-slot DnD, overlap clustering algorithms, custom event renderers, and multi-view week/day/month architecture.

---

## 3. Side-by-Side 28-Row Suitability Matrix

**Rating Scale**:
- **Excellent**: Purpose-built or 1:1 structural match for the Smart Week Planner surface.
- **High**: Strong primitives needing light composition glue.
- **Medium**: Partial or accent-level fit (useful for selected sub-elements).
- **Low**: Visually fights dense 15-minute time grids or lacks structural primitives.
- **N/A**: Single-surface specialist outside that column's scope.

| # | Resource | Category | Calendar Grid & Event Cards | KPI / Filters / Controls | Planner AI Chatbox | Light / Dark Theming | Zero-Build CDN vs. Bundler Viability |
|---|---|---|---|---|---|---|---|
| 1 | **coss ui (Origin UI)** | Shadcn Registry | **High** — Crisp 1px hairlines, `tabular-nums` time headers, dense card borders | **Excellent** — Segmented `Week\|Day\|Agenda`, week nav, crisp date/time inputs | **Medium** — Clean input/dialog shells; pair with AI kit for threads | **High** — High-contrast Tailwind v4 light/dark CSS vars | **Bundler / Copy-Paste** (Base UI + Tailwind v4) |
| 2 | **Magic UI** | Shadcn Registry | **Low** — Heavy beams/glows hurt 15m text legibility | **High** — `NumberTicker` for KPI focus hours, `BentoGrid` | **Medium** — `ShimmerButton` for primary "Apply AI Plan" CTA | **High** — Dark-first Tailwind tokens with light variants | **Bundler / Copy-Paste** (React + Motion) |
| 3 | **Aceternity UI** ⚠️ | Shadcn Registry | **Low** — 3D tilt/spotlights fight dense overlapping slots | **Medium** — `FloatingDock` inspiration for desktop/gallery | **Low** — Marketing spectacle over utilitarian readability | **Medium** — Dark-first aesthetic; light mode secondary | **Bundler / Copy-Paste** (Commercial Pro tier) |
| 4 | **KokonutUI** | Shadcn Registry | **Medium** — Clean pastel bento/profile cards for Agenda | **High** — `Action Search Bar (⌘K)`, filter chips | **Excellent** — `AI Input` composer + prompt suggestion chips | **High** — Soft modern light/dark Tailwind polarity | **Bundler / Copy-Paste** (shadcn CLI & MCP) |
| 5 | **Cult UI** | Shadcn Registry | **Medium** — Soft tactile card textures for Agenda/inspector | **High** — `Expandable Dock` for mobile view switchers | **High** — AI SDK agent prompt patterns & compact pills | **High** — Tactile light/dark CSS variables | **Bundler / Copy-Paste** (namespaced registry) |
| 6 | **Animate UI** ⚠️ | Shadcn Registry | **Medium** — Spring card hover/layout motion (keep subtle) | **Excellent** — Sliding `Tabs` indicator + animated theme icons | **Medium** — Smooth accordion/disclosure transitions | **High** — Animated sun/moon toggle + CSS vars | **Bundler / Copy-Paste** (MIT + Commons Clause ⚠️) |
| 7 | **Shadcnblocks** ⚠️ | Shadcn Registry | **Medium** — Timeline/agenda block scaffolding | **High** — Full dashboard shells & sidebar filter layouts | **Low** — General SaaS blocks, not agentic chat | **High** — Standard `shadcn/ui` `.dark` CSS variables | **Bundler / Copy-Paste** (Commercial Pro tiers ⚠️) |
| 8 | **assistant-ui** | AI-Chat Kit | **N/A** — Chat-only primitive layer | **Low** — Minimal thread controls only | **Excellent** — Composable `Thread`, `Composer`, `ActionBar`, auto-scroll | **High** — Neutral Tailwind/Radix light & dark tokens | **Bundler / React** (`@assistant-ui/react`) |
| 9 | **Vercel AI Elements** | AI-Chat Kit | **N/A** — AI-UI specialist (renders inline event diffs) | **Medium** — Compact status badges & plan disclosures | **Excellent** — `ChainOfThought` trace, `Tool` diff cards, `PromptInput` | **Excellent** — Geist monochrome light/dark tokens | **Bundler / Copy-Paste** (`shadcn/ui` + AI SDK) |
| 10 | **Prompt Kit** | AI-Chat Kit | **N/A** — AI-UI specialist | **Medium** — Quick-action suggestion pills | **Excellent** — Modular `PromptInput`, `ChatContainer`, `ChainOfThought` | **High** — Airy Tailwind light/dark variables | **Bundler / Copy-Paste** (`shadcn/ui` + Tailwind) |
| 11 | **CopilotKit** | AI-Chat Kit | **Medium** — Shared frontend/calendar state sync pattern | **Medium** — Embedded sidebar triggers & status pills | **Excellent** — `<CopilotSidebar />` + HITL Confirm/Adjust/Reject cards | **High** — Configurable light/dark copilot themes | **Bundler / React** (AG-UI protocol) |
| 12 | **NLUX** ⚠️ | AI-Chat Kit | **N/A** — Drop-in chat widget only | **Low** — Persona header only | **High** — `<AiChat />`, streaming Markdown, vanilla JS mode | **High** — Built-in light/dark widget themes | **Bundler / Vanilla JS** (Modified MPL-2.0 ⚠️) |
| 13 | **HeroUI (NextUI)** | Design System | **High** — Squircle event cards (`16–22px`) + soft glass surfaces | **Excellent** — Frosted topbars, pill tabs, popover sheets | **High** — Translucent drawer/sheet + modern composer cards | **Excellent** — Native Tailwind v4 light/dark polarity | **Bundler / React** (React Aria + Tailwind v4) |
| 14 | **Park UI** | Design System | **High** — Editorial hairline rules & calm card geometry | **Excellent** — `SegmentGroup`, `DatePicker`, `Popover`, `Drawer` | **High** — Clean flat surface for divider-separated turns | **Excellent** — Archival paper light / warm charcoal dark | **Bundler / Multi-Framework** (Ark UI + Tailwind/Panda) |
| 15 | **Ark UI** | Design System | **Medium** — Headless container/tooltip hooks only | **Excellent** — `Splitter` (resizable chat pane), `DatePicker`, `SegmentGroup` | **Medium** — Headless `Dialog`/`Popover` for inline previews | **N/A** — Unstyled `Zag.js` state machines | **Bundler / Multi-Framework** (React/Vue/Solid/Svelte) |
| 16 | **Radix Themes** | Design System | **High** — `Card`, `Badge`, `ScrollArea` with crisp 1px borders | **Excellent** — `SegmentedControl`, `Badge`, `Popover`, `Select` | **High** — Dense WorkOS/Linear inspector & tool cards | **Excellent** — 12-step `--gray`/`--accent` `.light`/`.dark` | **Direct CDN** (`@radix-ui/themes@3.3.0/styles.css`) |
| 17 | **Base UI** | Design System | **Medium** — Headless popovers/tooltips for event cards | **Excellent** — Accessible `Tabs`, `Select`, `Popover`, `Dialog` | **Medium** — Headless composer/action primitives | **N/A** — Unstyled headless foundation | **Bundler / React** (`@base-ui-components/react`) |
| 18 | **Mantine** | Design System | **High** — `Timeline` (Agenda view) + dense grid cards | **Excellent** — `@mantine/dates`, `Spotlight (⌘K)`, `SegmentedControl` | **High** — `Drawer`, `Paper`, clean form inputs | **Excellent** — CSS vars `data-mantine-color-scheme` | **Bundler / React** (`@mantine/core`) |
| 19 | **React Aria Components** | Design System | **High** — Keyboard-navigable `GridList` & event popovers | **Excellent** — Accessible `Calendar`, `RangeCalendar`, `DatePicker` | **Medium** — Accessible `ListBox` & modal dialogs | **N/A** — Unstyled WAI-ARIA primitives | **Bundler / React** (`react-aria-components`) |
| 20 | **daisyUI** | Design System | **High** — Semantic `card`, `badge`, tightened grid cells | **Excellent** — `tabs-box`, `join` nav, `badge` filter pills | **Excellent** — Native `chat-start`/`chat-end` + `chat-bubble` | **Excellent** — Instant `data-theme` (`nord`/`emerald` ↔ `night`/`dim`) | **Direct CDN** (`daisyui@5` + `themes.css` + TW v4) |
| 21 | **Catalyst** ⚠️ | Design System | **High** — Refined Agenda description lists & hairline rings | **Excellent** — Editorial app shells & clean header controls | **Medium** — Clean list/turn typography blueprint | **High** — Crisp light/dark Tailwind classes | **Design Reference Only** (Proprietary Commercial ⚠️) |
| 22 | **Tremor / Tremor Raw** | Design System | **Low** — Analytics cards, not spatial time slots | **Excellent** — KPI focus-hour strip, tracker bars, sparklines | **Low** — Metric cards only | **High** — Tailwind light/dark analytics tokens | **Bundler / Copy-Paste** (Tailwind + Radix + Recharts) |
| 23 | **Schedule-X** | Calendar Kit | **Excellent** — Native Week, Day, Month, Agenda + DnD | **High** — Built-in view switcher & date navigation | **N/A** — Calendar engine only | **Excellent** — Native dark mode + `@schedule-x/theme-shadcn` | **Direct CDN** (`@schedule-x/calendar@2.36.0` UMD + theme CSS) |
| 24 | **FullCalendar** ⚠️ | Calendar Kit | **Excellent** — `timeGridWeek`, `timeGridDay`, `listWeek`, 15m snap | **High** — Built-in toolbar & custom header buttons | **N/A** — Calendar engine only | **High** — `--fc-*` CSS vars (Timeline AGPLv3/Pro ⚠️) | **Direct CDN** (`fullcalendar@6.1.22/index.global.min.js`) |
| 25 | **DayPilot** ⚠️ | Calendar Kit | **High** — Lite Day/Week/Month grid with drag/resize | **Medium** — Classic enterprise toolbar | **N/A** — Calendar engine only | **Medium** — CSS themeable (Pro tier commercial ⚠️) | **Bundler / Vanilla** (`daypilot-lite-react`) |
| 26 | **big-calendar & ilamy** | Calendar Kit | **Excellent** — Tailwind/shadcn Week/Day/Agenda + RFC 5545 | **Excellent** — View switcher, category filters, working hours | **N/A** — Calendar engine reference | **Excellent** — Native `shadcn/ui` `.dark` tokens | **Bundler / Reference** (Next.js + Tailwind + shadcn) |
| 27 | **React DayPicker** | Calendar Kit | **Medium** — Mini-month sidebar widget, not time grid | **Excellent** — Accessible date-range & week-number picker | **Medium** — Inline date selector inside AI draft cards | **High** — Clean CSS variables & Tailwind styling | **Bundler / React** (`react-day-picker` + `date-fns`) |
| 28 | **React Big Calendar & TOAST UI** | Calendar Kit | **Excellent** — Overlap clustering, time-slot DnD, multi-view | **High** — View toolbar & custom header slots | **N/A** — Calendar engine only | **Medium** — Custom CSS overrides required | **Bundler / Vanilla** (`tui.calendar` framework-agnostic) |

---

## 4. CDN & Standalone HTML Viability Guide

Because `ui-exploration/prototypes/<slug>/index.html` run as standalone HTML files **without Vite, Webpack, or Node build steps** (and without touching `redesigned-ui`'s root), choosing verified CDN patterns prevents broken styles and runtime script failures.

### 4.1 Zero-Build Full Stack: `daisyUI v5` + `@tailwindcss/browser@4` (jsDelivr)

```html
<link href="https://cdn.jsdelivr.net/npm/daisyui@5" rel="stylesheet" type="text/css" />
<link href="https://cdn.jsdelivr.net/npm/daisyui@5/themes.css" rel="stylesheet" type="text/css" />
<script src="https://cdn.jsdelivr.net/npm/@tailwindcss/browser@4"></script>
```

- **Gotcha**: `daisyui@5` main CSS only ships `light` and `dark`. You **must** also include `daisyui@5/themes.css` when switching `data-theme` to `nord`, `emerald`, `cupcake`, `night`, `dim`, or `dracula`.
- **Usage Tip**: Use `chat chat-start` / `chat chat-end` + `chat-bubble` for Planner AI, and tighten calendar grid cells with Tailwind utility classes (`rounded-md border border-base-300`) so time slots remain crisp rather than overly bubbly.

### 4.2 Token-Driven SaaS Density: `@radix-ui/themes` CSS CDN

```html
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/@radix-ui/themes@3.3.0/styles.css" />
```

- **Gotcha**: Radix Themes variables (`--color-background`, `--gray-1..12`, `--accent-9`) do **not** activate automatically on `<body>` unless wrapped in `.radix-themes` along with `.light`/`.light-theme` or `.dark`/`.dark-theme` (plus `data-accent-color` / `data-gray-color` attributes when using full theme wrappers, or consuming the CSS scale tokens directly).

### 4.3 Drop-In Time-Grid Engine: `Schedule-X` (`@schedule-x/theme-default` / `@schedule-x/theme-shadcn`) CDN

Load Preact and `@preact/signals` UMD bundles in **exact dependency order** before Schedule-X, and **pin matching `2.x` versions** (verified HTTP `200` at `@2.36.0`) across `@schedule-x/calendar`, `@schedule-x/theme-default`, and `@schedule-x/theme-shadcn`:

```html
<script src="https://cdn.jsdelivr.net/npm/preact@10.23.2/dist/preact.min.js"></script>
<script src="https://cdn.jsdelivr.net/npm/preact@10.23.2/hooks/dist/hooks.umd.js"></script>
<script src="https://cdn.jsdelivr.net/npm/@preact/signals-core@1.8.0/dist/signals-core.min.js"></script>
<script src="https://cdn.jsdelivr.net/npm/@preact/signals@1.3.0/dist/signals.min.js"></script>
<script src="https://cdn.jsdelivr.net/npm/preact@10.23.2/jsx-runtime/dist/jsxRuntime.umd.js"></script>
<script src="https://cdn.jsdelivr.net/npm/preact@10.23.2/compat/dist/compat.umd.js"></script>
<script src="https://cdn.jsdelivr.net/npm/@schedule-x/calendar@2.36.0/dist/core.umd.js"></script>
<!-- Base default theme CSS (use this for the default Material theme) -->
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/@schedule-x/theme-default@2.36.0/dist/index.css" />
<!-- Or swap/override with theme-shadcn (introduced in 2.10.0+) when passing theme: 'shadcn' in createCalendar -->
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/@schedule-x/theme-shadcn@2.36.0/dist/index.css" />
```

- **Gotcha**: Base calendar CSS lives in `@schedule-x/theme-default` (not `@schedule-x/calendar/dist/index.css`, which does not exist in `dist/`), and `@schedule-x/theme-shadcn` was introduced in `2.10.0+` — pinning `@2.36.0` across `@schedule-x/calendar`, `@schedule-x/theme-default`, and `@schedule-x/theme-shadcn` resolves HTTP `200` for all files. Pass `theme: 'shadcn'` to `createCalendar({ ... })` when using `@schedule-x/theme-shadcn`, and never mix `@2.x` UMD JS with `@4.x` theme CSS.

### 4.4 Drop-In Utilitarian Engine: `FullCalendar v6` CDN

```html
<script src="https://cdn.jsdelivr.net/npm/fullcalendar@6.1.22/index.global.min.js"></script>
```

- **Gotcha**: FullCalendar v6 bundles its CSS directly inside `index.global.min.js` (do **not** add a separate `main.css` link, which causes a 404). Override `--fc-border-color`, `--fc-today-bg-color`, and `--fc-event-bg-color` for dark mode and custom visual styling.

### 4.5 Consuming React / `shadcn/ui` Registries in Standalone Prototypes

Registries like **`coss ui`**, **`Vercel AI Elements`**, **`Prompt Kit`**, **`KokonutUI`**, **`assistant-ui`**, and **`HeroUI`** distribute TypeScript/JSX source expecting Vite/Next.js + npm dependencies (`motion`, `@base-ui-components/react`, `@assistant-ui/react`). For zero-build standalone HTML prototypes, pair **Tailwind v4 Browser CDN** (or self-contained CSS custom properties) with **vanilla JS** to implement their exact visual grammar, token scales, and component anatomy cleanly without bundler fragility.

---

## 5. Edge Cases, Licensing Traps & Visual Anti-Patterns

1. **Visual Anti-Pattern — Heavy Motion/Glow on Dense 15m Grids**: Applying Magic UI `BorderBeam` or Aceternity 3D-tilt/spotlight gradients onto overlapping 15-minute event blocks destroys text legibility, introduces hover-jitter during drag/resize, and violates `prefers-reduced-motion`. Restrict motion accents to the AI thinking indicator, active `Next:` status dot, or primary CTA button.
2. **Licensing Trap — NLUX Modified MPL-2.0**: Explicitly prohibits using NLUX source files in AI training datasets or automated code-translation pipelines; do not copy NLUX source into AI-managed or commercial templates without legal review.
3. **Licensing Trap — Animate UI (MIT + Commons Clause)**: Permitted inside end-user applications and websites, but **forbidden** to repackage or sell as a competing component kit or template marketplace product.
4. **Licensing Trap — Commercial / Dual-License Boundaries**: `Catalyst` (Tailwind Plus proprietary), `Aceternity Pro`, `Shadcnblocks Pro`, `HeroUI Pro`, `Magic UI Pro`, `DayPilot Pro`, and `FullCalendar Resource/Timeline` (AGPLv3/Commercial) must not be scraped or redistributed; use only MIT/Apache 2.0 cores or original Tailwind/CSS implementations inspired by their visual grammar.
5. **Runtime Hygiene — Root Service Worker (`sw.js`) & Favicon 404s**: Because `redesigned-ui/index.html:315` registers `sw.js` at the root, `ui-exploration/` pages must **never** call `navigator.serviceWorker.register(...)`, and every HTML page must embed an inline `<link rel="icon" type="image/svg+xml" href="data:image/svg+xml,..." />` to prevent `/favicon.ico` 404 console errors.
6. **Layout Trap — Scroll Containment in Sticky AI Sidebars**: `assistant-ui` / `Prompt Kit` / `#chatMessages` containers fail to scroll independently if `.ai-chat-panel` lacks an explicit bounded height (`height: calc(100vh - ...)` + `min-height: 0` on flex children).

---

## 6. Contrasting Prototype Mapping & Incremental Adoption Path

### 6.1 Mapping to the 4 Standalone Exploration Prototypes

| Prototype Slug | Design System DNA | Light / Dark Tokens | Calendar & Card Treatment | Planner AI Chatbox Personality |
|---|---|---|---|---|
| [`cal-linear-precision`](./prototypes/cal-linear-precision/index.html) | **coss ui (Origin UI)** + **Radix Themes** + **Vercel AI Elements** + **`lramos33/big-calendar`** | Crisp `#ffffff` / Linear Obsidian `#0b0d10`, opaque `1px` borders, `Inter` + `JetBrains Mono` (`tabular-nums`) | High-density `1px` grid, compact event cards with dot + left bar, crisp segmented `Week \| Day \| Agenda` | **Agentic Command Terminal**: collapsible `ChainOfThought` parse step, structured `Tool` diff card (*Apply / Edit*), `⌘K` composer |
| [`cupertino-glass-bento`](./prototypes/cupertino-glass-bento/index.html) | **HeroUI** + **KokonutUI** + **Animate UI** + **Tremor** + **CopilotKit** | Translucent `backdrop-blur-xl` frosted glass, squircle `16–22px` radii, electric azure `#006FEE` + mint/violet | Soft elevated squircle cards, spring-sliding pill tabs, Tremor-style Bento KPI strip (Focus Hours, Free Blocks, Next Up) | **Conversational Copilot Sheet**: floating glass drawer, KokonutUI prompt chips, CopilotKit-style HITL schedule approval card |
| [`swiss-editorial-paper`](./prototypes/swiss-editorial-paper/index.html) | **Park UI (Ark UI)** + **Catalyst** + **assistant-ui** + **React DayPicker** | Archival warm paper `#faf8f5` / warm charcoal `#161514`, `Instrument Serif` + `Plus Jakarta Sans`, `4–6px` radii | Hairline architectural rules, muted earthy tags (terracotta, sage, ochre, indigo), generous whitespace | **Calm Editorial Assistant**: flat divider-separated `assistant-ui` turns (no chat bubbles), quiet inline action bar & preview card |
| [`daisyui-themeable-studio`](./prototypes/daisyui-themeable-studio/index.html) | **daisyUI v5** + **Tailwind v4 CDN** + **Cult UI** + **Schedule-X (`theme-shadcn`)** | Instant semantic `data-theme` switching (`nord`/`emerald` light ↔ `night`/`dim` dark) | Semantic `card`, `badge`, `tabs-box`, color-coded category pills, crisp tightened time-grid | **Friendly Coach Messenger**: native `chat-start`/`chat-end` `chat-bubble` layout, Cult UI quick-action chips, rich summary card |

### 6.2 Incremental Adoption Path into `redesigned-ui`

Once visual exploration identifies a winning direction, changes can be adopted safely into `redesigned-ui` in **3 incremental phases**:

1. **Phase 1 — Zero-Risk CSS Token & Surface Upgrade (Vanilla CSS, zero dependencies)**: Port the chosen palette variables, border/radius geometry, typography pairing, and event-card anatomy directly into `styles.css` (`:root` and `body.dark`) while keeping `app.js` and `server.mjs` intact.
2. **Phase 2 — Planner AI Chatbox UX Upgrade (Vanilla JS + HTML)**: Adopt the winning chatbox pattern (e.g., `Vercel AI Elements` collapsible `ChainOfThought` parse summary + diff preview, `assistant-ui` flat turn actions, or `Tremor` KPI focus-hour strip) inside `index.html` and `app.js`.
3. **Phase 3 — Optional Component Architecture Migration (Vite + React + TypeScript)**: Only if future complexity warrants a build step (e.g., multi-calendar sync, team resource views, or rich generative UI), migrate to `Vite + React + Tailwind v4` adopting `coss ui` / `Base UI` (or `HeroUI` / `Park UI`), `Schedule-X`, and `assistant-ui` / `Vercel AI Elements`.
