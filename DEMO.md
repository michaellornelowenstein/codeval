# Demo Commands

## Single file

codeval review src/Handler.cs
codeval review src/Handler.cs --out md,json

## Single-file diff

git diff HEAD~1 -- src/Handler.cs | codeval review --diff -

## Multi-file commit (auto-routes to parallel engine)

git diff main...feature | codeval review --diff -
git diff main...feature | codeval review --diff - --concurrency 8
git diff main...feature | codeval review --diff - --triage-threshold 60 --max-ai-files 10

## CI gate

git diff main...feature | codeval review --diff - --ci
echo "Exit: $?"   # 0=clean 1=major 2=blocker

## Stack audit

codeval audit src/MSI.Core.Apis/

## Web UI

codeval serve   # http://localhost:3847

## Switch provider

AI_PROVIDER=openai codeval review src/Handler.cs
AI_PROVIDER=ollama codeval review src/Handler.cs   # free, local

## Demo

npm run demo:fast