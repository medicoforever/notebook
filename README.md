# SourceNotebook — Gemini Grounded Research Notebook

Live App: **[https://medicoforever.github.io/notebook/](https://medicoforever.github.io/notebook/)**

A client-side research notebook modeled on Gemini Notebooks (NotebookLM). Upload documents, PDFs, pasted text, and web sources, select which sources to query, and receive strict, verbatim-cited answers grounded entirely in your content.

---

## ✨ Features

- **Multi-Key Random Rotation & Automatic Failover**:
  - Insert any number of Gemini API keys.
  - Requests randomly select an active key to distribute rate limits.
  - If a key encounters rate limits (`429 RESOURCE_EXHAUSTED`), auth errors (`403`), or transient errors (`503`), the system automatically fails over to another key at random from the pool.
  - Safe client-side storage: Keys are stored exclusively in your browser's `localStorage` and never transmitted to external servers.

- **Full Gemini Model Selection**:
  - Choose any Gemini model for reasoning, chat, and synthesis directly from the top bar:
    - `gemini-4-hydrogen` *(Flagship deep reasoning & multimodal)*
    - `gemini-4-neon` *(Next-generation frontier architecture)*
    - `gemini-3.8-flash` *(Ultra-fast low latency)*
    - `gemini-3.6-flash` *(Balanced production standard)*
    - `gemini-robotics-er-2-preview` *(Embodied intelligence preview)*
    - `gemini-3-flash-preview` *(Fast preview release)*
    - `gemini-3.5-flash-lite` *(High throughput efficiency)*
    - Custom model input option (type any Gemini model ID)

- **Dedicated RAG Architecture**:
  - Dedicated RAG embedding model (`gemini-embedding-2`) handles dense semantic passage retrieval.
  - Under 60,000 characters: lossless full-context grounding.
  - Over 60,000 characters: hybrid semantic + lexical BM25/RRF passage retrieval with neighbor context expansion.

- **Strict Source Grounding & Citations**:
  - Closed-book reasoning: Answers strictly from selected sources with zero extrapolation.
  - Interactive citations: Click any inline `[1]`, `[2]` citation to jump to and highlight the exact quote in the original source.

- **100% Client-Side on GitHub Pages**:
  - Hosted directly as a static web app on GitHub Pages. No backend server required.

---

## 🚀 Quick Start (Local Development)

```bash
# Clone repository
git clone https://github.com/medicoforever/notebook.git
cd notebook

# Install dependencies
npm install --legacy-peer-deps

# Start development server
npm run dev
# Or with standard vite:
npx vite

# Build for production / GitHub Pages
npm run build
```

---

## 🔑 Adding API Keys

1. Click **Add Gemini Key** (or the Keys button) in the top navigation bar.
2. Paste one or more Gemini API keys (from [Google AI Studio](https://aistudio.google.com/app/apikey)).
3. Multiple keys can be separated by commas, newlines, or spaces.
4. Click **Test All Keys** to verify validity and view real-time status.

---

## 📄 License

MIT
