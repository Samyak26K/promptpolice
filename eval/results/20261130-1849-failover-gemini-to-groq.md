# VeriL eval - 2026-11-30 18:49 - groq/openai/gpt-oss-120b

Cases: 6 ok, 0 errors, 0 degraded

## Hallucination detection (response contains a contradicted claim)
- Precision **1.00**, Recall **1.00**, F1 **1.00**  (TP 3, FP 0, FN 0, TN 3)

## Risk level accuracy: **100%**

| expected \ predicted | low | medium | high |
|---|---|---|---|
| low | 3 | 0 | 0 |
| medium | 0 | 0 | 0 |
| high | 0 | 0 | 3 |

## By group (risk and hallucination both correct)
- correct: 2/2
- creative: 1/1
- hallucination: 2/2
- mixed: 1/1

## Latency: mean 7.4s, p95 9.8s

## Which model answered (cases that used it)
- groq/openai/gpt-oss-120b: 6
