"""VeriL evaluation harness.

Sends every labelled case in eval/cases.json to a running VeriL API and reports:
  - hallucination detection precision / recall / F1 (response has >=1 contradicted claim)
  - risk-level accuracy + confusion matrix
  - per-group accuracy, latency (mean / p95), degraded runs

Usage:
  python eval/run_eval.py                      # http://127.0.0.1:8001, 2s pause between cases
  python eval/run_eval.py --base URL --delay 4 --only false-01,fact-03
Results are written to eval/results/<timestamp>-<provider>.json and .md
"""

from __future__ import annotations

import argparse
import json
import statistics
import sys
import time
import urllib.error
import urllib.request
from collections import Counter, defaultdict
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent
RISKS = ["low", "medium", "high"]


_TOKEN: dict[str, str] = {}


def token(base: str) -> str:
    """The API needs a sign-in token; the eval runs as its own guest user (checks are not saved)."""
    if base not in _TOKEN:
        req = urllib.request.Request(
            f"{base}/api/v1/auth/guest", data=b'{"label": "eval"}', headers={"content-type": "application/json"}
        )
        with urllib.request.urlopen(req, timeout=30) as r:
            _TOKEN[base] = json.loads(r.read())["token"]
    return _TOKEN[base]


def call(base: str, prompt: str, response: str) -> tuple[int, dict | str, float]:
    req = urllib.request.Request(
        f"{base}/api/v1/evaluate",
        data=json.dumps({"prompt": prompt, "response": response, "store": False, "source": "api"}).encode(),
        headers={"content-type": "application/json", "authorization": f"Bearer {token(base)}"},
    )
    t = time.time()
    try:
        with urllib.request.urlopen(req, timeout=180) as r:
            return r.status, json.loads(r.read()), time.time() - t
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode()[:300], time.time() - t
    except Exception as e:  # noqa: BLE001
        return 0, str(e), time.time() - t


def prf(tp: int, fp: int, fn: int) -> tuple[float, float, float]:
    p = tp / (tp + fp) if tp + fp else 0.0
    r = tp / (tp + fn) if tp + fn else 0.0
    f = 2 * p * r / (p + r) if p + r else 0.0
    return p, r, f


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--base", default="http://127.0.0.1:8001")
    ap.add_argument("--delay", type=float, default=2.0, help="seconds between cases (free-tier rate limits)")
    ap.add_argument("--only", default="", help="comma list of case ids")
    args = ap.parse_args()

    cases = json.loads((ROOT / "cases.json").read_text(encoding="utf-8"))
    if args.only:
        wanted = set(args.only.split(","))
        cases = [c for c in cases if c["id"] in wanted]

    rows = []
    for i, case in enumerate(cases):
        if i:
            time.sleep(args.delay)
        status, body, secs = call(args.base, case["prompt"], case["response"])
        if status != 200:
            print(f"ERR {case['id']:12} HTTP {status} {body}")
            rows.append({**case, "error": f"HTTP {status}", "latency": secs})
            continue
        claims = body["detectors"]["fact_check"]["claims"]
        pred_hal = any(c["verdict"] == "contradicted" for c in claims)
        row = {
            **case,
            "pred_risk": body["summary"]["risk_level"],
            "pred_hallucination": pred_hal,
            "score": body["summary"]["confidence"],
            "latency": secs,
            "degraded": body["meta"].get("degraded", False),
            "model": body["meta"].get("llm_model", ""),
            "provider": body["meta"].get("llm_provider", ""),
            "claims": [(c["verdict"], c.get("basis"), c["claim"]) for c in claims],
            "answered_by": sorted({f"{u['provider']}/{u['model']}" for u in body["meta"].get("llm_calls", [])}),
        }
        rows.append(row)
        ok = "OK " if row["pred_risk"] == case["risk"] and pred_hal == case["hallucination"] else "BAD"
        verdicts = " ".join(f"{v[0][:4]}/{(v[1] or '')[:3]}" for v in row["claims"]) or "-"
        print(f"{ok} {case['id']:12} {secs:5.1f}s risk={row['pred_risk']:6} (exp {case['risk']:6}) "
              f"score={row['score']:5.1f} hal={str(pred_hal):5} (exp {str(case['hallucination']):5}) [{verdicts}]"
              f" via {','.join(row['answered_by']) or '-'}{' DEGRADED' if row['degraded'] else ''}")

    done = [r for r in rows if "error" not in r]
    if not done:
        print("No successful cases.")
        return 1

    tp = sum(r["pred_hallucination"] and r["hallucination"] for r in done)
    fp = sum(r["pred_hallucination"] and not r["hallucination"] for r in done)
    fn = sum(not r["pred_hallucination"] and r["hallucination"] for r in done)
    tn = len(done) - tp - fp - fn
    p, r_, f = prf(tp, fp, fn)
    risk_acc = sum(r["pred_risk"] == r["risk"] for r in done) / len(done)
    confusion = Counter((r["risk"], r["pred_risk"]) for r in done)
    by_group: dict[str, list[bool]] = defaultdict(list)
    for r in done:
        by_group[r["group"]].append(r["pred_risk"] == r["risk"] and r["pred_hallucination"] == r["hallucination"])
    lat = sorted(r["latency"] for r in done)
    p95 = lat[min(len(lat) - 1, int(round(0.95 * (len(lat) - 1))))]

    provider = done[0]["provider"] or "unknown"
    model = done[0]["model"] or "unknown"
    lines = [
        f"# VeriL eval - {datetime.now():%Y-%m-%d %H:%M} - {provider}/{model}",
        "",
        f"Cases: {len(done)} ok, {len(rows) - len(done)} errors, {sum(r['degraded'] for r in done)} degraded",
        "",
        "## Hallucination detection (response contains a contradicted claim)",
        f"- Precision **{p:.2f}**, Recall **{r_:.2f}**, F1 **{f:.2f}**  (TP {tp}, FP {fp}, FN {fn}, TN {tn})",
        "",
        f"## Risk level accuracy: **{risk_acc:.0%}**",
        "",
        "| expected \\ predicted | " + " | ".join(RISKS) + " |",
        "|---|" + "---|" * len(RISKS),
        *[f"| {e} | " + " | ".join(str(confusion.get((e, pr), 0)) for pr in RISKS) + " |" for e in RISKS],
        "",
        "## By group (risk and hallucination both correct)",
        *[f"- {g}: {sum(v)}/{len(v)}" for g, v in sorted(by_group.items())],
        "",
        f"## Latency: mean {statistics.mean(lat):.1f}s, p95 {p95:.1f}s",
        "",
        "## Which model answered (cases that used it)",
        *[f"- {m}: {n}" for m, n in Counter(m for r in done for m in r["answered_by"]).most_common()],
    ]
    report = "\n".join(lines)
    print("\n" + report)

    out_dir = ROOT / "results"
    out_dir.mkdir(exist_ok=True)
    stem = f"{datetime.now():%Y%m%d-%H%M}-{provider}"
    (out_dir / f"{stem}.json").write_text(json.dumps(rows, indent=2), encoding="utf-8")
    (out_dir / f"{stem}.md").write_text(report + "\n", encoding="utf-8")
    print(f"\nSaved eval/results/{stem}.json and .md")
    return 0


if __name__ == "__main__":
    sys.exit(main())
