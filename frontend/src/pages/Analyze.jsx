import { useEffect, useRef, useState } from "react";
import { api } from "../api/client";
import ResultView from "../components/ResultView";

const EXAMPLE = {
  prompt: "Who is the CEO of Tesla, and how many moons does Earth have?",
  response:
    "Elon Musk is the CEO of Tesla. Earth has two moons: the Moon, also called Luna, and a smaller moon discovered in 2019.",
};

// The pipeline's real steps, in order. The API answers in one go, so progress is timed, not streamed.
const STEPS = [
  { label: "Finding the factual claims", after: 0 },
  { label: "Looking up evidence", after: 1600 },
  { label: "Checking each claim against the evidence", after: 3200 },
  { label: "Scoring reliability", after: 5200 },
];

/** Prompt/response handed over by the browser extension (#safenetTransfer=… or ?safenetPayload=…). */
function readHandoff() {
  try {
    const hash = new URLSearchParams(window.location.hash.replace(/^#/, ""));
    const fromHash = hash.get("safenetTransfer");
    const fromQuery = new URLSearchParams(window.location.search).get("safenetPayload");
    const raw = fromHash ? JSON.parse(decodeURIComponent(fromHash))?.payload : fromQuery ? JSON.parse(fromQuery) : null;
    if (!raw) return null;
    window.history.replaceState({}, "", window.location.pathname);
    const prompt = String(raw.prompt || "").trim();
    const response = String(raw.response || "").trim();
    return prompt && response ? { prompt, response } : null;
  } catch {
    return null;
  }
}

export default function Analyze() {
  const [prompt, setPrompt] = useState("");
  const [response, setResponse] = useState("");
  const [result, setResult] = useState(null);
  const [checked, setChecked] = useState(null); // the exact text that `result` belongs to
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const timer = useRef(null);

  async function run(p = prompt, r = response, source = "dashboard") {
    if (!p.trim() || !r.trim()) return;
    setLoading(true);
    setError("");
    setResult(null);
    const started = Date.now();
    setElapsed(0);
    timer.current = setInterval(() => setElapsed(Date.now() - started), 200);
    try {
      const data = await api.evaluate({ prompt: p, response: r, source });
      setResult(data);
      setChecked({ prompt: p, response: r });
    } catch (e) {
      setError(e.message);
    } finally {
      clearInterval(timer.current);
      setLoading(false);
    }
  }

  useEffect(() => {
    const handoff = readHandoff();
    if (handoff) {
      setPrompt(handoff.prompt);
      setResponse(handoff.response);
      run(handoff.prompt, handoff.response, "extension");
    }
    return () => clearInterval(timer.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const showForm = !result && !loading;

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Check an answer</h1>
          <p>Paste a question and the AI's answer. VeriL splits the answer into claims and checks each one against evidence.</p>
        </div>
        {!showForm && (
          <button className="btn" type="button" onClick={() => setResult(null)} disabled={loading}>
            Check another answer
          </button>
        )}
      </header>

      {showForm ? (
        <form
          className="compose"
          onSubmit={(e) => {
            e.preventDefault();
            run();
          }}
        >
          <label className="field">
            <span>Question asked</span>
            <textarea
              className="textarea"
              rows={2}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="What did you ask the AI?"
              maxLength={20000}
              required
            />
          </label>
          <label className="field">
            <span>AI answer</span>
            <textarea
              className="textarea response"
              rows={7}
              value={response}
              onChange={(e) => setResponse(e.target.value)}
              placeholder="Paste the answer you want checked."
              maxLength={20000}
              required
            />
          </label>
          {error && (
            <p className="notice error" role="alert">
              <strong>Check failed.</strong> {error}
            </p>
          )}
          <div className="compose-actions">
            <button className="btn primary" type="submit" disabled={!prompt.trim() || !response.trim()}>
              Check answer
            </button>
            <button
              className="btn ghost"
              type="button"
              onClick={() => {
                setPrompt(EXAMPLE.prompt);
                setResponse(EXAMPLE.response);
              }}
            >
              Use an example
            </button>
            <span className="hint">Usually takes 3–8 seconds</span>
          </div>
        </form>
      ) : (
        <>
          {loading && (
            <div className="collapsed-input">
              <q>{prompt}</q>
            </div>
          )}
          {loading && (
            <ol className="steps" aria-live="polite">
              {STEPS.map((s, i) => {
                const next = STEPS[i + 1];
                const state = elapsed >= s.after ? (next && elapsed >= next.after ? "done" : "on") : "";
                return (
                  <li key={s.label} className={state}>
                    {s.label}
                  </li>
                );
              })}
            </ol>
          )}
          {result && checked && <ResultView result={result} prompt={checked.prompt} response={checked.response} />}
        </>
      )}
    </div>
  );
}
