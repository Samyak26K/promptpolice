import { useEffect, useState } from "react";
import { Pencil, RotateCcw } from "lucide-react";
import { api } from "../api/client";
import { confirm } from "../lib/dialog";
import { toast } from "../lib/toast";

const ACTION_LABEL = { block: "Block", warn: "Warn", flag: "Flag" };
const ACTION_DESC = {
  block: "Typing guard blocks sending · answers that contain it are marked risky",
  warn: "Typing guard warns, you can still send",
  flag: "Only recorded, nothing is blocked",
};

/** Turn the effective groups back into the adjustments the API stores. */
function toSettings(groups) {
  const out = {};
  for (const g of groups) {
    out[g.id] = { enabled: g.enabled, action: g.action, off: g.items.filter((i) => !i.enabled).map((i) => i.id), extra: g.extra };
  }
  return out;
}

/**
 * Personal data / Secrets / Medical details. The rules themselves are built in; each user can turn a group
 * on/off, change its action, switch single items off and add their own words. "Reset" restores the defaults.
 * Saved on the account, so the extension's typing guard and every check follow the same choices.
 */
export default function BuiltInRules() {
  const [groups, setGroups] = useState(null);
  const [editing, setEditing] = useState(null); // group id
  const [draft, setDraft] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api.builtinRules().then((r) => setGroups(r.groups)).catch((e) => setError(e.message));
  }, []);

  async function save(next, message) {
    setError("");
    try {
      const r = await api.saveBuiltinRules(toSettings(next));
      setGroups(r.groups);
      toast(message);
      return true;
    } catch (e) {
      setError(e.message);
      return false;
    }
  }

  const toggleGroup = (g) => save(groups.map((x) => (x.id === g.id ? { ...x, enabled: !x.enabled } : x)), g.enabled ? `${g.name} turned off` : `${g.name} turned on`);

  function startEdit(g) {
    setEditing(g.id);
    setDraft({ ...g, items: g.items.map((i) => ({ ...i })), words: g.extra.join("\n") });
  }

  async function saveDraft(e) {
    e.preventDefault();
    const extra = draft.words.split("\n").map((w) => w.trim()).filter(Boolean);
    const { words, ...rest } = draft;
    if (await save(groups.map((x) => (x.id === draft.id ? { ...rest, extra } : x)), `${draft.name} saved`)) setEditing(null);
  }

  async function reset() {
    if (!(await confirm({ title: "Reset built-in rules?", message: "All your changes to Personal data, Secrets and Medical details go back to the default.", confirmLabel: "Reset" }))) return;
    try {
      const r = await api.resetBuiltinRules();
      setGroups(r.groups);
      setEditing(null);
      toast("Built-in rules reset");
    } catch (e) {
      setError(e.message);
    }
  }

  if (!groups) return <div className="skeleton" style={{ height: 160 }} aria-hidden="true" />;
  const changed = groups.some((g) => g.customized);

  return (
    <section className="box" style={{ paddingTop: 12, paddingBottom: 8 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <h2 className="box-h grow" style={{ margin: "6px 0 4px" }}>Built in <span className="count">{groups.length}</span></h2>
        {changed && (
          <button type="button" className="btn" onClick={reset}><RotateCcw size={14} aria-hidden="true" /> Reset to default</button>
        )}
      </div>
      <p className="muted" style={{ margin: "0 0 4px", fontSize: 13 }}>
        They protect you in the extension while you type, and in every check here. You can adjust them; the rules themselves stay built in.
      </p>
      {error && <p role="alert" style={{ color: "var(--red)" }}>{error}</p>}
      <div className="rows fade-in">
        {groups.map((g) => (
          <div key={g.id} className={`policy ${g.enabled ? "" : "off"}`}>
            <label className="switch" title={g.enabled ? "Turn off" : "Turn on"}>
              <input type="checkbox" role="switch" checked={g.enabled} onChange={() => toggleGroup(g)} aria-label={`${g.name} on`} />
              <span />
            </label>
            <div className="grow">
              <h3>{g.name} {g.customized && <span className="tag" title="You changed this rule">Changed</span>}</h3>
              <p className="desc"><span className={`tag ${g.action}`}>{ACTION_LABEL[g.action]}</span> · {ACTION_DESC[g.action]}</p>
              {editing === g.id ? (
                <form className="builtin-edit" onSubmit={saveDraft}>
                  <label className="field">
                    <span>Action</span>
                    <select value={draft.action} onChange={(e) => setDraft({ ...draft, action: e.target.value })}>
                      {Object.keys(ACTION_LABEL).map((a) => (
                        <option key={a} value={a}>{ACTION_LABEL[a]}{a === g.default_action ? " (default)" : ""}</option>
                      ))}
                    </select>
                  </label>
                  <fieldset className="field">
                    <legend>What it looks for</legend>
                    <div className="checks">
                      {draft.items.map((it, n) => (
                        <label key={it.id} className="check">
                          <input type="checkbox" checked={it.enabled}
                            onChange={() => setDraft({ ...draft, items: draft.items.map((x, k) => (k === n ? { ...x, enabled: !x.enabled } : x)) })} />
                          {it.label}
                        </label>
                      ))}
                    </div>
                  </fieldset>
                  <label className="field">
                    <span>Your own words (one per line)</span>
                    <textarea rows={3} value={draft.words} placeholder="e.g. employee id" onChange={(e) => setDraft({ ...draft, words: e.target.value })} />
                  </label>
                  <div style={{ display: "flex", gap: 8 }}>
                    <button type="submit" className="btn primary">Save</button>
                    <button type="button" className="btn" onClick={() => setEditing(null)}>Cancel</button>
                  </div>
                </form>
              ) : (
                <div className="rules">
                  {g.items.map((i) => <code key={i.id} className={i.enabled ? "" : "struck"} title={i.enabled ? undefined : "Turned off"}>{i.label}</code>)}
                  {g.extra.map((w) => <code key={`x-${w}`} className="mine" title="Added by you">{w}</code>)}
                </div>
              )}
            </div>
            {editing !== g.id && (
              <button type="button" className="btn icon" onClick={() => startEdit(g)} aria-label={`Edit ${g.name}`} title="Edit"><Pencil size={16} /></button>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}
