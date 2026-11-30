# Leafwit

**Leafwit** is a privacy-first Chrome Extension (Manifest V3) built for the **#BuildHybridAI** hackathon by Firebase. It helps learners study languages and review notes directly from real web pages and video subtitles using **Firebase AI Logic hybrid inference** — running locally on Chrome's built-in **Gemini Nano** when supported and seamlessly falling back to **Gemini in the Cloud** when needed.

## Try it in 2 minutes (no build)

1. Download the judging build from the link in the Devpost submission and unzip it.
2. Open `chrome://extensions` → toggle **Developer mode** on → click **Load unpacked** → select the unzipped folder.
3. Use **Chrome 139+ on desktop**. If Gemini Nano shows as unavailable, enable the two flags listed in [Prerequisites](#prerequisites) and relaunch Chrome.
4. Open a news article in a language you're learning, highlight a sentence, and click the **Explain** pill. Note the **On-device** badge.
5. Turn Wi-Fi off and explain another short sentence: it still works on-device.
6. Turn Wi-Fi on, open **Study** (Private review), and upload a long PDF (up to 40 pages): it routes to the cloud and says why.
7. Open **Settings** → **Your AI this week** to see the on-device vs. cloud split.

---

## Features

### 1. Read & Remember (On Any Web Page)
- **Instant Contextual Explanation**: Highlight any sentence on a web page and click the floating **Explain** pill button (or right-click → **Explain with Leafwit**).
- **Side Panel Breakdown**: Displays a natural translation, overall meaning/nuance, key vocabulary with readings (including **hiragana + romaji** and inline `<ruby>` readings for Japanese), and a level-matched grammar note.
- **Offline Support**: Short selections in supported language pairs keep working on-device even with Wi-Fi off.
- **Full-Sentence Flashcards**: Click **Save** to store the **entire sentence** — together with its translation, vocabulary breakdown, grammar note, page title, and source URL — into your local spaced-repetition deck (preserving existing SRS progress if re-saved).
- **Go Deeper (Cloud)**: Request a detailed grammatical & register breakdown or rewrite the selected passage for your exact level (**Beginner**, **Intermediate**, or **Advanced**).

### 2. Subtitle Mode (YouTube & Netflix)
- **DOM-Only Caption Capture**: Reads subtitles/captions already displayed in the page DOM on **YouTube** and **Netflix** (zero audio capture).
- **One-Click or Shortcut (`⌥L` / `Alt+L`)**: When Subtitle Mode is enabled, a compact **Explain line (`⌥L`)** pill overlays the video player. Clicking it or pressing `Alt+L` pauses playback, grabs the active subtitle line, and opens it in the Side Panel.
- **Configurable Target Language**: Explains the subtitle line using the same hybrid on-device/cloud flow (defaults to your browser language, changeable in one click to any language), with readings for Japanese and a concise grammar note.
- **Save with Video Context**: Stores the subtitle line as a review card with the **show/video title** and **playback timestamp** (`MM:SS`).
- **Isolated Site Adapters & Image-Subtitle Detection**: Each site's DOM selectors live in an isolated adapter (`src/content/subtitles/adapters/youtube.ts` and `netflix.ts`) for easy maintenance, and the Netflix adapter explicitly detects when Japanese subtitles are rendered as SVG/bitmap images instead of DOM text and displays a clear explanation.

### 3. Private Review (Notes, PDF & TXT)
- Paste study notes or upload a **PDF** or **TXT** file directly in the Side Panel (parsed 100% locally via bundled `pdfjs-dist`).
- **Practice-Test Detection**: Automatically detects practice tests and quizzes — local code extracts the questions, options, passages, and answer key verbatim, while AI translates instructions and generates explanations and flashcards.
- **"No AI" Fallback**: If a practice test includes an answer key and AI is unavailable (for example, offline without Nano ready or on a transient error), Leafwit still renders the extracted interactive quiz locally with a **No AI** badge.
- Generates savable **flashcards** and an interactive **multiple-choice quiz** with instant answer explanations.
- **Hybrid Routing & Limits**: Uses a **language-aware token estimator** (accounting for higher CJK/Kana/Hangul token density vs. Latin prose) so typical study notes (`≤ 2,500` est. tokens) run privately on-device while larger documents automatically fall back to the cloud. Supports files up to **10 MB**, **40 pages** for PDFs, and **30,000 est. tokens**.

### 4. Local Spaced-Repetition Deck
- Review saved web sentences, video subtitle lines, and study flashcards with **Again / Good / Easy** scheduling inside the Side Panel.
- All settings, cards, and review schedules live locally in `chrome.storage.local` — no account, no login, and no backend database.

### 5. Flexible Language Pair Settings & Your AI This Week
- **I'm learning**: You can choose from 24+ languages or **Auto-detect** (powered by local script and word heuristics). Which pairs run on-device depends on what Gemini Nano supports in your Chrome version, so Leafwit checks `LanguageModel.availability()` for the exact pair before every request, routes unsupported pairs to the cloud, and says why in the UI.
- **Explain in**: Defaults automatically to your browser language (`navigator.language`) for both web reading and Subtitle Mode, both independently changeable.
- **Learner level**: Beginner, Intermediate, or Advanced.
- **Your AI this week**: A privacy-preserving weekly summary card in Settings showing your on-device vs. cloud request split and how many characters were processed strictly inside your browser (storing counts only, never your text).

---

## How Hybrid Inference Works in Leafwit

All inference in Leafwit uses **Firebase AI Logic** via the official Firebase JS SDK (`firebase/app`, `firebase/ai`, `firebase/app-check`) with `GoogleAIBackend` (Gemini Developer API). Chrome's `LanguageModel.availability()` and `LanguageModel.create()` are used only to check Gemini Nano status/language-pair availability and trigger model downloads — never to prompt directly. Every response displays an **On-device**, **Cloud**, or **No AI** badge (plus the routing reason) via `result.response.inferenceSource`.

| Workflow | Mode Used | Why On-Device vs. Cloud? |
| :--- | :--- | :--- |
| **Read & Remember / Subtitle Mode** (supported language pair & ≤ 800 est. tokens) | `InferenceMode.PREFER_ON_DEVICE` | Fast, private, free, and works offline via Chrome's Gemini Nano; automatically falls back to Cloud if Nano is still downloading or busy. |
| **Read & Remember / Subtitle Mode** (unsupported Nano language pair or > 800 est. tokens) | `InferenceMode.ONLY_IN_CLOUD` | Before calling `PREFER_ON_DEVICE`, Leafwit checks `LanguageModel.availability({ expectedInputs, expectedOutputs })` for the active input/output language pair. If Nano doesn't support that pair yet, Leafwit routes directly to Gemini Cloud and explains why in the UI. |
| **Go Deeper** (Detailed Grammar / Level Rewrite) | `InferenceMode.ONLY_IN_CLOUD` | Deeper linguistic reasoning and multi-sentence level adaptation benefit from full-scale cloud Gemini models. |
| **Private Review** (≤ 2,500 language-aware est. tokens & supported pair) | `InferenceMode.PREFER_ON_DEVICE` | Personal study notes stay completely on-device whenever they fit Nano's context window and language capabilities. |
| **Private Review** (> 2,500 language-aware est. tokens, up to 30,000) | `InferenceMode.ONLY_IN_CLOUD` | Larger PDFs (up to 40 pages / 10 MB) and study guides exceed Gemini Nano's local context window and route to Gemini Cloud. |

### Structured Output Across Both Runtimes
- **On-device (`onDeviceParams`)**: Passes `expectedInputs` / `expectedOutputs` language tags and enforces JSON structure via `promptOptions.responseConstraint`.
- **Cloud (`inCloudParams`)**: Enforces structured JSON via `generationConfig.responseMimeType = "application/json"` and `generationConfig.responseSchema`, backed by a resilient JSON parser fallback.

---

## Privacy

- **On-device requests never leave the browser**: When Gemini Nano handles an explanation or study pack, everything stays on your machine.
- **Minimal cloud scope**: When a request uses Gemini in the cloud (unsupported language pair, long PDF/notes, or Go Deeper), only the selected text or uploaded document text is sent to Gemini through Firebase AI Logic.
- **No audio capture**: Subtitle Mode reads rendered caption text from the page DOM only.
- **Local file parsing & storage**: PDFs are parsed locally with bundled `pdfjs-dist`. Saved cards, language settings, and the weekly usage counter (counts and character totals only — never text, URLs, or page titles) live in `chrome.storage.local`.
- **Zero accounts or tracking**: No sign-in, no external database, and no analytics.

---

## Known Limitations

- **Gemini Nano language coverage varies by Chrome version**: Leafwit checks `LanguageModel.availability()` per pair at runtime and falls back to the cloud when a pair isn't supported locally yet.
- **Desktop Chrome only**: Chrome's Side Panel API and built-in Gemini Nano Prompt API are currently available on desktop Chrome (v139+) only.
- **Image-based Netflix subtitles**: Netflix occasionally renders certain subtitle tracks (including some Japanese tracks) as SVG/bitmap images rather than selectable DOM text; Leafwit detects this and displays a clear notice instead of failing silently.
- **App Check debug token**: Bundling an App Check debug token is intended for local development and hackathon judging; a public Chrome Web Store release would replace it with a production attestation provider.

---

## Prerequisites

1. **Node.js 18+** and `npm`.
2. **Google Chrome (Desktop, v139+)** — Firebase AI Logic hybrid on-device inference requires Chrome 139+ on desktop.
   - *Optional — Enable Gemini Nano in Chrome*: If Gemini Nano shows as unavailable, open `chrome://flags/#optimization-guide-on-device-model` (set to **Enabled BypassPerfRequirement**) and `chrome://flags/#prompt-api-for-gemini-nano-multimodal-input` (set to **Enabled**), then relaunch Chrome. Leafwit also includes a **Download** button in the Side Panel status bar when Nano is in the `downloadable` state.
3. **A Firebase Project** with **Firebase AI Logic** and **App Check** enabled.

---

## Setup & App Check Debug Token Registration

### 1. Configure Firebase AI Logic
1. Go to the [Firebase Console](https://console.firebase.google.com/) and create or select a project.
2. Register a **Web App** in Project Settings and copy the `firebaseConfig` values.
3. Open **AI Logic** in the Firebase Console (or run `npx firebase-tools@latest init ailogic`) and enable the **Gemini Developer API** backend.

### 2. Register an App Check Debug Token
Because Chrome extensions run under a `chrome-extension://<id>` origin and Manifest V3 forbids loading external reCAPTCHA scripts, Leafwit initializes App Check before any AI call using Firebase's **`CustomProvider`** paired with `self.FIREBASE_APPCHECK_DEBUG_TOKEN` (zero external scripts loaded):

1. In the Firebase Console, open **Build → App Check → Apps**.
2. Click the **`⋮` (overflow menu)** next to your Web App and select **Manage debug tokens**.
3. Click **Add debug token**, enter a name (e.g., `Leafwit Local Extension`), generate a UUIDv4 token, and click **Save**.
   *(Alternatively, leave `VITE_FIREBASE_APPCHECK_DEBUG_TOKEN=true` on your first run, right-click inside the Leafwit Side Panel → **Inspect** → **Console**, copy the logged `AppCheck debug token: "..."` UUID, register it in **Manage debug tokens**, and paste it into `.env` so it stays constant across reloads.)*

### 3. Create Your `.env` File
```bash
cp .env.example .env
```
Edit `.env` and fill in your Firebase Web App config and App Check debug token:
```dotenv
VITE_FIREBASE_API_KEY=AIzaSy...
VITE_FIREBASE_AUTH_DOMAIN=your-project.firebaseapp.com
VITE_FIREBASE_PROJECT_ID=your-project
VITE_FIREBASE_STORAGE_BUCKET=your-project.firebasestorage.app
VITE_FIREBASE_MESSAGING_SENDER_ID=1234567890
VITE_FIREBASE_APP_ID=1:1234567890:web:abcdef123456
VITE_FIREBASE_APPCHECK_DEBUG_TOKEN=xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx
VITE_FIREBASE_CLOUD_MODEL=gemini-3.8-flash
```

---

## Build & Load Unpacked Extension

1. **Install dependencies and build**:
   ```bash
   npm install
   npm run build
   ```
   This compiles TypeScript, bundles the Side Panel + Service Worker, and builds the content script (including Subtitle Mode adapters) as a self-contained classic IIFE (`dist/content.js`) inside `dist/`.
   - Optional: Run `npm run package` to build and create `leafwit-v1.0.0.zip` in the project root (with `manifest.json` at the archive root) for sharing a pre-built copy.

2. **Load into Chrome**:
   - Open `chrome://extensions` in Google Chrome.
   - Toggle **Developer mode** on (top-right corner).
   - Click **Load unpacked** and select the generated **`dist/`** directory inside this project.

3. **Try it out**:
   - Click the **Leafwit** toolbar icon to complete the quick language onboarding in the Side Panel.
   - **Web reading**: Open any article, highlight a sentence, and click the floating **Explain** button!
   - **Subtitle Mode**: Open a video on YouTube or Netflix with captions enabled and click **Explain line** over the video (or press **`⌥L` / `Alt+L`**)!

---

## Permissions Used

Leafwit requests only the minimum Manifest V3 permissions required:
- `sidePanel`: Opens the study and explanation Side Panel alongside any web page or video.
- `contextMenus`: Adds the right-click *"Explain with Leafwit"* menu item on selected text.
- `storage`: Stores your language preferences, saved sentence/subtitle cards, flashcards, spaced-repetition intervals, and weekly request counts locally on your device.

---

## License

Released under the [MIT License](./LICENSE).
