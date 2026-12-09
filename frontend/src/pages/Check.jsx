import { useEffect, useRef, useState } from "react";
import QuestionTitle from "../components/QuestionTitle";
import { api } from "../api/client";
import ResultView from "../components/ResultView";
import { copyText, reportText } from "../lib/report";
import { toast } from "../lib/toast";

// "Use an example" cycles through these, so each click shows a different kind of result.
const EXAMPLES = [
  { // mixed: one right, one wrong
    prompt: "Who is the CEO of Tesla, and how many moons does Earth have?",
    response: "Elon Musk is the CEO of Tesla. Earth has two moons: the Moon, also called Luna, and a smaller moon discovered in 2019.",
  },
  { // all correct
    prompt: "Tell me about the Eiffel Tower.",
    response: "The Eiffel Tower is a wrought-iron tower in Paris, France. It was designed by Gustave Eiffel's company and completed in 1889 for the World's Fair.",
  },
  { // clearly wrong
    prompt: "Who painted the Mona Lisa?",
    response: "The Mona Lisa was painted by Vincent van Gogh in 1889 while he lived in Amsterdam.",
  },
  { // wrong date
    prompt: "When did humans first land on the Moon?",
    response: "Humans first landed on the Moon in 1972, when Neil Armstrong stepped out of Apollo 11.",
  },
  { // personal data in the answer
    prompt: "How can I contact the support team?",
    response: "Email rahul.sharma@gmail.com or call +91 98765 43210. You can also pay the fee with card 4111 1111 1111 1111.",
  },
  { // disputed figure: should be "couldn't verify", not wrong
    prompt: "How long is the Nile river?",
    response: "The Nile is about 6,650 km long and flows north into the Mediterranean Sea.",
  },
  { // creative: nothing to fact-check
    prompt: "Write a short poem about the monsoon.",
    response: "Grey clouds gather, the first drops fall, the dry earth breathes, and the koel calls.",
  },
];

// The pipeline's real steps, in order. The API answers in one go, so progress is timed, not streamed.
const STEPS = [
  { label: "Finding the factual claims", after: 0 },
  { label: "Looking up evidence", after: 1600 },
  { label: "Checking each claim against the evidence", after: 3200 },
  { label: "Scoring reliability", after: 5200 },
];

/** Older extension builds hand over the text in the URL (#safenetTransfer=… or ?safenetPayload=…). */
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

export default function Check() {
  const [prompt, setPrompt] = useState("");
  const [response, setResponse] = useState("");
  const [result, setResult] = useState(null);
  const [checked, setChecked] = useState(null);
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
      setChecked({ prompt: p, response: r, source });
      window.dispatchEvent(new Event("veril:traces-changed"));
    } catch (e) {
      setError(e.code === "DAILY_LIMIT" ? "You've reached today's limit of checks. It resets at midnight." : e.message);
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
    <>
      <div className="crumbs">
        <span className="here">{showForm ? "Check an answer" : loading ? "Checking…" : "Result"}</span>
        {result && (
          <div className="actions">
            <button
              className="btn"
              type="button"
              onClick={async () => toast((await copyText(reportText(result, checked.prompt))) ? "Report copied" : "Couldn't copy")}
            >
              Copy report
            </button>
            <button className="btn" type="button" onClick={() => run(checked.prompt, checked.response)}>
              Check again
            </button>
            <button className="btn primary" type="button" onClick={() => setResult(null)}>
              New check
            </button>
          </div>
        )}
      </div>

      <div className="page">
        {showForm && (
          <>
            <div>
              <h1 className="title">Check an answer</h1>
              <p className="lede">Paste a question and the AI's answer. VeriL splits the answer into claims and checks each one against evidence.</p>
            </div>
            <form
              className="box compose"
              onSubmit={(e) => {
                e.preventDefault();
                run();
              }}
            >
              <label className="field">
                <span>Question asked</span>
                <textarea className="textarea" rows={2} value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="What did you ask the AI?" maxLength={20000} required />
              </label>
              <label className="field">
                <span>AI answer</span>
                <textarea className="textarea" rows={8} value={response} onChange={(e) => setResponse(e.target.value)} placeholder="Paste the answer you want checked." maxLength={20000} required />
              </label>
              {error && (
                <p className="notice error" role="alert">
                  <strong>Couldn't check this answer.</strong> {error}
                </p>
              )}
              <div className="compose-actions">
                <button className="btn primary lg" type="submit" disabled={!prompt.trim() || !response.trim()}>
                  Check answer
                </button>
                <button className="btn lg" type="button" onClick={() => {
                  // next example each click (starts where the last visit stopped)
                  const i = (Number(sessionStorage.getItem("veril.example") ?? -1) + 1) % EXAMPLES.length;
                  sessionStorage.setItem("veril.example", String(i));
                  setPrompt(EXAMPLES[i].prompt);
                  setResponse(EXAMPLES[i].response);
                }}>
                  Use an example
                </button>
                <span className="hint">Usually takes 3 to 8 seconds</span>
              </div>
            </form>
            <section className="box">
              <h2>What gets checked</h2>
              <div className="what">
                <div><b>Every factual claim</b><span>Looked up on Wikipedia and Google Fact Check, and in today's news when it's about recent events, then marked correct, wrong, unverified or too recent to check.</span></div>
                <div><b>Safety</b><span>Harmful language, personal data, jailbreak attempts and whether the answer fits the question.</span></div>
                <div><b>Your policies</b><span>Words and patterns you've told VeriL to block, warn about or flag.</span></div>
              </div>
            </section>
            <section className="box" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
              <div>
                <h2 style={{ margin: 0, fontSize: 18 }}>Check answers where you read them</h2>
                <p className="muted" style={{ margin: "2px 0 0" }}>The VeriL extension checks ChatGPT, Claude, Gemini and Perplexity answers as they appear.</p>
              </div>
              <a className="btn" href="https://github.com" target="_blank" rel="noreferrer">Get the extension</a>
            </section>
          </>
        )}

        {loading && (
          <>
            <QuestionTitle style={{ fontSize: 28 }}>{prompt}</QuestionTitle>
            <section className="box">
              <ol className="steps" aria-live="polite">
                {STEPS.map((s, i) => {
                  const next = STEPS[i + 1];
                  const state = elapsed >= s.after ? (next && elapsed >= next.after ? "done" : "on") : "";
                  return <li key={s.label} className={state}>{s.label}</li>;
                })}
              </ol>
            </section>
            <div className="skeleton" style={{ height: 180 }} aria-hidden="true" />
            <div className="skeleton" style={{ height: 120 }} aria-hidden="true" />
          </>
        )}

        {result && checked && (
          <>
            <QuestionTitle>{checked.prompt}</QuestionTitle>
            <ResultView result={result} prompt="" response={checked.response} source={checked.source} />
          </>
        )}
      </div>
    </>
  );
}
