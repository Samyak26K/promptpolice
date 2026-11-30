import { useEffect, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { api } from "../api/client";

const CATEGORY = { pii: "Personal data", medical: "Medical", financial: "Financial", custom: "Custom" };
const ACTION = {
  block: "Block: mark the answer high risk",
  warn: "Warn: mark the answer at least medium risk",
  flag: "Flag: only record the match",
};
const BLANK = { name: "", category: "custom", rules: "", action: "warn" };

export default function Policies() {
  const [items, setItems] = useState([]);
  const [form, setForm] = useState(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const load = () => api.policies().then(setItems).catch((e) => setError(e.message));
  useEffect(() => {
    load();
  }, []);

  async function save(e) {
    e.preventDefault();
    setSaving(true);
    setError("");
    try {
      const rules = form.rules.split("\n").map((r) => r.trim()).filter(Boolean);
      await api.createPolicy({ name: form.name.trim(), category: form.category, rules, action: form.action });
      setForm(null);
      load();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function toggle(p) {
    await api.updatePolicy(p.id, { enabled: !p.enabled });
    load();
  }

  async function remove(p) {
    if (!window.confirm(`Delete the policy “${p.name}”?`)) return;
    await api.deletePolicy(p.id);
    load();
  }

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Policies</h1>
          <p>
            Rules your organisation cares about. Each rule is a word, phrase or regular expression checked against the question
            and the answer on every check.
          </p>
        </div>
        {!form && (
          <button className="btn primary" type="button" onClick={() => setForm(BLANK)}>
            <Plus aria-hidden="true" /> Add policy
          </button>
        )}
      </header>

      {error && (
        <p className="notice error" role="alert">
          {error}
        </p>
      )}

      {form && (
        <form className="policy-form" onSubmit={save}>
          <label className="field wide">
            <span>Name</span>
            <input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. No internal project names" required maxLength={120} />
          </label>
          <label className="field">
            <span>Category</span>
            <select className="select" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
              {Object.entries(CATEGORY).map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>When a rule matches</span>
            <select className="select" value={form.action} onChange={(e) => setForm({ ...form, action: e.target.value })}>
              {Object.entries(ACTION).map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </label>
          <label className="field wide">
            <span>Rules</span>
            <textarea className="textarea" rows={4} value={form.rules} onChange={(e) => setForm({ ...form, rules: e.target.value })} placeholder={"One per line, e.g.\nproject atlas\n\\d{3}-\\d{2}-\\d{4}"} required />
            <small>One rule per line. Matching ignores upper and lower case.</small>
          </label>
          <div className="compose-actions wide">
            <button className="btn primary" type="submit" disabled={saving}>
              Save policy
            </button>
            <button className="btn ghost" type="button" onClick={() => setForm(null)}>
              Cancel
            </button>
          </div>
        </form>
      )}

      {items.length === 0 && !form ? (
        <div className="empty">
          <h2>No policies yet</h2>
          <p>Add a policy to block or flag answers that mention things like customer IDs, internal code names or medical advice.</p>
        </div>
      ) : (
        <div className="policy-list">
          {items.map((p) => (
            <div key={p.id} className={`policy ${p.enabled ? "" : "off"}`}>
              <label className="check" title={p.enabled ? "Turn off" : "Turn on"}>
                <input type="checkbox" checked={p.enabled} onChange={() => toggle(p)} aria-label={`${p.name} enabled`} />
              </label>
              <div>
                <h3>{p.name}</h3>
                <p className="desc">
                  {CATEGORY[p.category]}, <span className={`action-word action-${p.action}`}>{p.action === "block" ? "Blocks" : p.action === "warn" ? "Warns" : "Flags"}</span>
                  {p.enabled ? "" : ", turned off"}
                </p>
                <div className="rules">
                  {p.rules.map((r) => (
                    <code key={r}>{r}</code>
                  ))}
                </div>
              </div>
              <button className="btn ghost sm danger" type="button" onClick={() => remove(p)} aria-label={`Delete ${p.name}`}>
                <Trash2 aria-hidden="true" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
