# Prerequisite-Based Error Prediction in Large Language Models

Private BE IT project repository — implementation and reproducibility assets only.

## Layout

- `research/` — Node.js research runner, target/probe preparation, extraction, grading, scoring, uncertainty analysis and automated tests. Includes frozen development data and saved response records.
- `demo/` — Phase-I interactive demonstration: offline replay, instructional simulation, and local inference through LM Studio.
- `demo/OFFLINE_DEMO.html` — standalone offline application.

No paper drafts, manuscripts, reports, presentations, or submission-related documents are included. No publication license is assigned.

## Run the demo

Open `demo/OFFLINE_DEMO.html` in a browser. It does not require a network connection or a running model.

For live local inference, install Node.js 20+ and start the LM Studio local API server on port 1234, then:

```sh
cd demo
node server.mjs
```

Open http://127.0.0.1:8765/ and select Live inference. Use one loaded local model.

Run the demo tests:

```sh
cd demo
npm test
```

## Research implementation

Node.js 20+ is required. Before running research tests, restore the bundled compressed data, verifying exact SHA-256 checksums.

```sh
cd research
node restore-data.mjs
npm test
```

Saved responses are development evidence only. New live runs, synthetic instructional data, and archived measured records are kept separate. The repository does not constitute a confirmatory empirical claim or a manuscript submission.

The retained release version is 1.0.0-rc.1. Publication-specific commands, paper assets, and duplicate historical release bundles are intentionally excluded.
