import { useEffect, useState } from "react";
import { confirm } from "../lib/dialog";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { admin, api } from "../api/client";
import { toast } from "../lib/toast";

const CATEGORY = { pii: "Personal data", medical: "Medical", financial: "Financial", custom: "Custom" };
const ACTION = {
  block: "Block: mark the answer high risk",
  warn: "Warn: mark the answer at least medium risk",
  flag: "Flag: only record the match",
};
// Always on, can't be turned off. Same rules as BUILTIN_GUARD_RULES in chrome-extension/content/ui.js
// (typing guard) and the server's personal-data check on every answer.
const BUILT_IN = [
  { name: "Personal data", action: "block", desc: "Typing guard blocks sending · answers with personal data are marked risky",
    rules: ["email addresses", "phone numbers", "card numbers", "Aadhaar", "PAN", "SSN"] },
  { name: "Secrets", action: "block", desc: "Typing guard blocks sending", rules: ["passwords", "API keys", "tokens", "private keys"] },
  { name: "Medical details", action: "warn", desc: "Typing guard warns, you can still send", rules: ["patient", "diagnosis", "prescription", "medical record", "PHI"] },
];

const BLANK = { name: "", category: "custom", rules: "", action: "warn" };

const USER_API = { list: api.policies, create: api.createPolicy, update: api.updatePolicy, remove: api.deletePolicy };
const GLOBAL_API = { list: admin.policies, create: admin.createPolicy, update: admin.updatePolicy, remove: admin.deletePolicy };

/** mode "user": your own policies (+ read-only ones set by admins). mode "global": admin page, applies to everyone. */
export default function Policies({ mode = "user" }) {
  const isGlobal = mode === "global";
  const src = isGlobal ? GLOBAL_API : USER_API;
  const [items, setItems] = useState(null);
  const [form, setForm] = useState(null); // { id?, name, category, rules, action }
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const load = () => src.list().then(setItems).catch((e) => setError(e.message));
  useEffect(() => {
    load();
  }, []);

  async function save(e) {
    e.preventDefault();
    setSaving(true);
    setError("");
    try {
      const body = {
        name: form.name.trim(),
        category: form.category,
        rules: form.rules.split("\n").map((r) => r.trim()).filter(Boolean),
        action: form.action,
      };
      if (form.id) await src.update(form.id, body);
      else await src.create(body);
      toast(form.id ? "Policy saved" : "Policy added");
      setForm(null);
      load();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function toggle(p) {
    await src.update(p.id, { enabled: !p.enabled });
    load();
  }

  async function remove(p) {
    if (!(await confirm({ title: "Delete policy?", message: `"${p.name}" will stop applying to new checks.`, confirmLabel: "Delete", danger: true }))) return;
    await src.remove(p.id);
    toast("Policy deleted");
    load();
  }

  return (
    <>
      {!isGlobal && <div className="crumbs"><span className="here">Policies</span></div>}
      <div className="page">
        <div className="page-head">
          <div>
            <h1 className="title">{isGlobal ? "Policies for everyone" : "Policies"}</h1>
            <p className="lede">
              {isGlobal
                ? "Rules that apply to every user, on every check and in the extension's typing guard. Users see them but can't change them."
                : "Rules you care about. Each rule is a word, phrase or regular expression checked against the question and the answer on every check, here and in the extension."}
            </p>
          </div>
          {!form && (
            <button className="btn primary" type="button" onClick={() => setForm(BLANK)}>
              <Plus aria-hidden="true" /> Add a policy
            </button>
          )}
        </div>

        {error && <p className="notice error" role="alert">{error}</p>}

        {form && (
          <form className="box policy-form fade-in" onSubmit={save}>
            <h2 className="wide" style={{ margin: 0 }}>{form.id ? "Edit policy" : "Add a policy"}</h2>
            <label className="field wide">
              <span>Name</span>
              <input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. No internal project names" required maxLength={120} autoFocus />
            </label>
            <label className="field">
              <span>Category</span>
              <select className="select" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
                {Object.entries(CATEGORY).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </label>
            <label className="field">
              <span>When a rule matches</span>
              <select className="select" value={form.action} onChange={(e) => setForm({ ...form, action: e.target.value })}>
                {Object.entries(ACTION).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </label>
            <label className="field wide">
              <span>Rules</span>
              <textarea className="textarea" rows={4} value={form.rules} onChange={(e) => setForm({ ...form, rules: e.target.value })} placeholder={"One per line, e.g.\nproject atlas\n\\d{3}-\\d{2}-\\d{4}"} required />
              <small>One rule per line: a word, a phrase or a regular expression. Upper and lower case are treated the same.</small>
            </label>
            <div className="compose-actions wide">
              <button className="btn primary" type="submit" disabled={saving}>Save policy</button>
              <button className="btn" type="button" onClick={() => setForm(null)}>Cancel</button>
            </div>
          </form>
        )}

        {!isGlobal && (
          <section className="box" style={{ paddingTop: 12, paddingBottom: 8 }}>
            <h2 className="box-h" style={{ margin: "6px 0 4px" }}>Built in <span className="count">{BUILT_IN.length}</span></h2>
            <p className="muted" style={{ margin: "0 0 4px", fontSize: 13 }}>Always on, for everyone. They protect you in the extension while you type, and in every check here.</p>
            <div className="rows fade-in">
              {BUILT_IN.map((p) => (
                <div key={p.name} className="policy">
                  <span className="tag" title="Built into VeriL, always on" style={{ marginTop: 2 }}>Built in</span>
                  <div className="grow">
                    <h3>{p.name}</h3>
                    <p className="desc"><span className={`tag ${p.action}`}>{p.action === "block" ? "Block" : "Warn"}</span> · {p.desc}</p>
                    <div className="rules">{p.rules.map((r) => <code key={r}>{r}</code>)}</div>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {items === null ? (
          <div className="skeleton" style={{ height: 160 }} aria-hidden="true" />
        ) : items.length === 0 && !form ? (
          <div className="box empty">
            <h2>{isGlobal ? "No policies yet" : "No policies of your own yet"}</h2>
            <p>Add a policy to block or flag answers that mention things like customer IDs, internal code names or medical advice.</p>
          </div>
        ) : items.length > 0 && (
          <section className="box" style={{ paddingTop: 12, paddingBottom: 8 }}>
            <h2 className="box-h" style={{ margin: "6px 0 4px" }}>{isGlobal ? "Policies for everyone" : "Your policies"} <span className="count">{items.length}</span></h2>
            <div className="rows fade-in">
              {items.map((p) => (
                <div key={p.id} className={`policy ${p.enabled ? "" : "off"}`}>
                  {!isGlobal && p.is_global ? (
                    <span className="tag" title="Set by an administrator for everyone" style={{ marginTop: 2 }}>Set by admin</span>
                  ) : (
                  <label className="switch" title={p.enabled ? "Turn off" : "Turn on"}>
                    <input type="checkbox" role="switch" checked={p.enabled} onChange={() => toggle(p)} aria-label={`${p.name} on`} />
                    <span />
                  </label>
                  )}
                  <div className="grow">
                    <h3>{p.name}</h3>
                    <p className="desc">
                      {CATEGORY[p.category]} · <span className={`tag ${p.action}`}>{p.action === "block" ? "Block" : p.action === "warn" ? "Warn" : "Flag"}</span>
                      {p.enabled ? "" : " · turned off"}
                    </p>
                    <div className="rules">{p.rules.map((r) => <code key={r}>{r}</code>)}</div>
                  </div>
                  {!(p.is_global && !isGlobal) && (<>
                  <button className="btn icon" type="button" aria-label={`Edit ${p.name}`}
                    onClick={() => setForm({ id: p.id, name: p.name, category: p.category, action: p.action, rules: p.rules.join("\n") })}>
                    <Pencil aria-hidden="true" />
                  </button>
                  <button className="btn icon danger" type="button" onClick={() => remove(p)} aria-label={`Delete ${p.name}`}>
                    <Trash2 aria-hidden="true" />
                  </button>
                  </>)}
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    </>
  );
}
