"""AI-assisted exact-arithmetic check of five exposed draft items, not human approval."""
import json
from fractions import Fraction as F
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
# These expressions were derived from question wording, separately from saved answer keys.
# They verify numerical interpretations only, not relevance or difficulty matching.
CALCULATIONS = {
    "gsm8k-0730": {
        "C": [("3/5 * 400", F(3, 5) * 400), ("5000 - 1200", F(3800)),
              ("450 * (1 - 2/3)", 450 * (1 - F(2, 3)))],
        "F": [("48 - 35 percentage points", F(13)), ("(12 + 18 + 30) / 3", F(60, 3)),
              ("max(3/7, 4/9)", max(F(3, 7), F(4, 9)))],
        "target": [("5000 * (1 - 2/5) * (1 - 2/3)", 5000 * (1-F(2, 5)) * (1-F(2, 3)))],
    },
    "gsm8k-0411": {
        "C": [("5.60 / 2", F("5.60") / 2), ("4 * 0.35", 4 * F("0.35")),
              ("15 - 4.50 - 3.25", F(15) - F("4.50") - F("3.25"))],
        "F": [("10 * 1.08", 10 * F("1.08")), ("2.5 * 16", F("2.5") * 16),
              ("(0.50 + 0.75 + 1.00) / 3", (F("0.50")+F("0.75")+1)/3)],
        "target": [("10 - (3 + 3/2) - 1.50 - 4*0.25", 10-(3+F(3, 2))-F("1.50")-4*F("0.25"))],
    },
    "gsm8k-0832": {
        "C": [("7 - 4", F(3)), ("2 + 3 + 5", F(10)), ("100 + 12 * 5", F(160))],
        "F": [("200 * (1 - 15/100)", 200*(1-F(15, 100))), ("12 * 9", F(108)),
              ("(40 + 50 + 60) / 3", F(150, 3))],
        "target": [("category allowances: 129 + 15*((6-4)+(2-1)+(20-10))", F(324)),
                   ("pooled allowance interpretation: 129 + 15*((6+2+20)-(4+2+1+10))", F(294))],
    },
    "gsm8k-0148": {
        "C": [("50 / 2", F(25)), ("2 * 35", F(70)), ("20 - 8 + 15", F(27))],
        "F": [("(150-120)/120 * 100", F(30, 120)*100), ("(12+18+24)/3", F(54, 3)),
              ("4 * 3", F(12))],
        "target": [("30 - 30/2 + 2*30", 30-F(30, 2)+2*30)],
    },
    "gsm8k-1123": {
        "C": [("7 * 12", F(84)), ("5 + 8 + 12", F(25)), ("(500-320)/4", F(180, 4))],
        "F": [("(15-12)/12 * 100", F(3, 12)*100), ("median(8,12,16,20,24)", F(16)),
              ("80 * (1 - 20/100)", 80*(1-F(20, 100)))],
        "target": [("(400-20)/10 - (2*6 + 2*4)", F(380, 10)-(2*6+2*4))],
    },
}


def main():
    candidate = json.loads((ROOT / "review/exploratory-cf-candidate-v2.json").read_text())
    checks, target_checks = [], []
    for target in candidate["targets"]:
        calculations = CALCULATIONS[target["id"]]
        for arm in ("C", "F"):
            assert len(target[arm]) == len(calculations[arm]) == 3
            for probe, (expression, answer) in zip(target[arm], calculations[arm]):
                checks.append({"target_id": target["id"], "arm": arm, "probe_index": probe["index"],
                               "expression": expression, "computed_exact": str(answer),
                               "saved_key": probe["gold_answer"], "matches": answer == F(probe["gold_answer"])})
        target_checks.append({"target_id": target["id"], "saved_key": target["gold_answer"],
                              "interpretations": [{"expression": expression, "computed_exact": str(answer),
                                                   "matches_saved_key": answer == F(target["gold_answer"])}
                                                  for expression, answer in calculations["target"]],
                              "ambiguity_review_needed": len(calculations["target"]) > 1})
    report = {"as_of": "2026-10-22", "status": "AI_ASSISTED_ARITHMETIC_ONLY",
              "human_approval": False, "external_inference_calls": 0,
              "caution": "All five targets are exposed development material. Correct keys do not establish topicality, route exclusion, matched difficulty or novelty.",
              "probe_checks": len(checks), "probe_key_matches": sum(c["matches"] for c in checks),
              "checks": checks, "target_interpretations": target_checks}
    (ROOT / "derived/candidate-arithmetic-audit.json").write_text(json.dumps(report, indent=2)+"\n")
    print(json.dumps({k: report[k] for k in ("status", "probe_checks", "probe_key_matches", "human_approval")}, indent=2))
    if not all(c["matches"] for c in checks):
        raise SystemExit(1)


if __name__ == "__main__":
    main()
