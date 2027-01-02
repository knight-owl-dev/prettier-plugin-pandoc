# The language server

How `packages/pandoc-language-server` goes from a key pressed to a finding
shown, and which part to open when something is off. Its config is in
[its README](../packages/pandoc-language-server/README.md).

## The parts

```mermaid
flowchart TD
  editor["an editor"]

  subgraph server ["packages/pandoc-language-server/src/"]
    main["server.js<br>when to check"]
    findings["findings/<br>what to report"]
    project["project/<br>which files, and their text"]
    open["open-files.js<br>text as typed"]
  end

  lint["pandoc-lint"]
  annotations["pandoc-annotations"]
  disk[("files on disk")]

  editor <--> main
  main --> findings
  main --> project
  findings --> project
  findings --> lint
  findings --> annotations
  project --> disk
  project --> open
```

A project is a folder with a `.pandoc-ls.yaml`. An open file's text comes from
the editor, saved or not; any other's from the disk. `pandoc-annotations` finds
the comments that turn findings off and on.

## On an edit

```mermaid
sequenceDiagram
  participant E as editor
  participant S as server.js
  participant P as project/
  participant F as findings/
  participant L as pandoc-lint

  E->>S: a file changed
  S->>P: which projects read it?
  P-->>S: their folders
  Note over S: wait for a pause in typing
  S->>F: check each
  F->>P: read the config and the chapters
  P-->>F: the project as it is now
  F->>L: lint the chapters as one document
  L-->>F: findings
  Note over F: give severities, drop what is hidden
  F->>E: the findings of each file
```

A change on disk takes the same path, where the editor tells of it.

## Where to look

First see whether `pandoc-lint` says the same of the chapters:
[playbook.md § Lint a manuscript](playbook.md#lint-a-manuscript). If it does,
the fault is in the lint, or in the parser below it.

| What is off                                              | Where                                           |
| -------------------------------------------------------- | ----------------------------------------------- |
| A finding in the editor that the lint alone doesn't give | `src/findings/`                                 |
| `exclude`, or an `off` or `on` comment, does nothing     | `src/findings/exclude.js`, `hidden.js`          |
| An underline in the wrong place                          | `src/findings/diagnostic.js`                    |
| The config is misread, or a chapter isn't found          | `src/project/`                                  |
| An edit to one chapter doesn't refresh another           | `src/project/projects.js`                       |
| Findings lag, or stop                                    | `src/server.js`; the server's log in the editor |
| The server doesn't start or restart in VS Code           | `editors/vscode/src/client/`                    |
