# codeval

## Quickstart

cp .env.example .env          # then set ANTHROPIC_API_KEY
npm install

### Review a file

node src/cli.js review path/to/Handler.cs

### Pipe a diff

git diff HEAD~1 | node src/cli.js review --diff -

### Web UI (paste-and-click)

node src/cli.js serve
