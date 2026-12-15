"""Create blank, answer-blinded reviewer forms; never writes approval records."""
import csv
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def records(name):
    return [json.loads(line) for line in (ROOT / name).read_text().splitlines() if line.strip()]


def write_csv(name, columns, rows):
    with (ROOT / name).open("w", newline="", encoding="utf-8") as stream:
        writer = csv.DictWriter(stream, fieldnames=columns)
        writer.writeheader()
        writer.writerows(rows)


def main():
    audit = json.loads((ROOT / "derived/archive-audit.json").read_text())
    excluded = set(audit["exposure"]["excluded_candidates"])
    targets = [t for t in records("review/target-candidates.jsonl") if t["id"] not in excluded]
    probes = records("review/calibration-candidates.jsonl")
    write_csv("review/target-review-template.csv", [
        "target_id", "source", "question", "reviewer_id", "review_date",
        "independent_answer", "independent_solution", "solution_route_1", "solution_route_2",
        "semantic_template_group", "necessary_skills", "control_skills_unrelated",
        "near_miss_skills", "near_miss_topic_rationale", "near_miss_route_exclusion",
        "ambiguity", "decision", "notes",
    ], [{"target_id": t["id"], "source": t["source"], "question": t["question"]} for t in targets])
    write_csv("review/calibration-review-template.csv", [
        "probe_id", "skill", "level", "calibration_role", "question", "reviewer_id", "review_date",
        "independent_answer", "independent_solution", "decision", "notes",
    ], [{"probe_id": p["id"], **{key: p[key] for key in ("skill", "level", "calibration_role", "question")}}
        for p in probes])
    print(json.dumps({"target_rows": len(targets), "calibration_rows": len(probes),
                      "decisions": "ALL BLANK", "benchmark_answers": "OMITTED",
                      "semantic_family_review": "PENDING"}, indent=2))


if __name__ == "__main__":
    main()
