# Architecture

## What happens when I click Generate?

Suppose you type `Draft a sign-in check` on a blank line. Before sending it, open **View text**. The title and nearby prose can leave your laptop with the instruction when you use Claude. The demo adapter answers locally.

```snapdoc-flow
{
  "v": 1,
  "nodes": [
    {
      "id": "n0",
      "kind": "start",
      "label": "Generate",
      "x": 100,
      "y": 80
    },
    {
      "id": "n1",
      "kind": "step",
      "label": "Collect context",
      "x": 300,
      "y": 80
    },
    {
      "id": "n2",
      "kind": "step",
      "label": "POST /api/ai/run",
      "x": 500,
      "y": 80
    },
    {
      "id": "n3",
      "kind": "step",
      "label": "Check request",
      "x": 700,
      "y": 80
    },
    {
      "id": "n4",
      "kind": "step",
      "label": "Run AiPort",
      "x": 700,
      "y": 240
    },
    {
      "id": "n5",
      "kind": "step",
      "label": "Validate reply",
      "x": 500,
      "y": 240
    },
    {
      "id": "n6",
      "kind": "step",
      "label": "Review card",
      "x": 300,
      "y": 240
    },
    {
      "id": "n7",
      "kind": "end",
      "label": "Accept",
      "x": 100,
      "y": 240
    }
  ],
  "edges": [
    {
      "from": "n0",
      "to": "n1"
    },
    {
      "from": "n1",
      "to": "n2"
    },
    {
      "from": "n2",
      "to": "n3"
    },
    {
      "from": "n3",
      "to": "n4"
    },
    {
      "from": "n4",
      "to": "n5"
    },
    {
      "from": "n5",
      "to": "n6"
    },
    {
      "from": "n6",
      "to": "n7"
    }
  ]
}
```

1. **Browser.** `writingContext.ts` reads the current editor state, including unsaved text. Write here takes bounded context. Summarise document explicitly requests the full eligible prose and refuses an incomplete summary input. Both omit screenshots, OCR, marks, maps, code, tables and link destinations.
2. **HTTP.** The Fastify route checks the local connection, origin, AI header and request shape. The service checks the serialized size before it reserves capacity. The server supplies the system prompt.
3. **Provider.** The service calls `AiPort`. The Claude adapter passes user JSON on standard input to a separate CLI process. The fake matches the instruction to a recording.
4. **Return path.** Server-sent events carry provisional text. Only a validated result can reach review. The browser checks the insertion against the editor schema, tests the Markdown round trip and checks that the document still matches. Accept makes one undoable edit.

Selecting prose targets a replacement. The editor sends numbered markers for mixed formatting, keeps link destinations local and checks the returned markers before restoring the original marks. A map change sends the current graph and an instruction through the same AI route. Each has its own output checks.

## What happens when I press Export?

Click **Export PDF**, then keep typing. The job prints the revision it captured. The next edit belongs to a later export.

```snapdoc-flow
{
  "v": 1,
  "nodes": [
    {
      "id": "n0",
      "kind": "start",
      "label": "Export PDF",
      "x": 100,
      "y": 80
    },
    {
      "id": "n1",
      "kind": "step",
      "label": "POST /api/exports",
      "x": 300,
      "y": 80
    },
    {
      "id": "n2",
      "kind": "step",
      "label": "Freeze version",
      "x": 500,
      "y": 80
    },
    {
      "id": "n3",
      "kind": "decision",
      "label": "Cached?",
      "x": 700,
      "y": 80
    },
    {
      "id": "n4",
      "kind": "step",
      "label": "Queue job",
      "x": 700,
      "y": 240
    },
    {
      "id": "n5",
      "kind": "step",
      "label": "Render in worker",
      "x": 500,
      "y": 240
    },
    {
      "id": "n6",
      "kind": "step",
      "label": "Store PDF",
      "x": 300,
      "y": 240
    },
    {
      "id": "n7",
      "kind": "end",
      "label": "Download",
      "x": 100,
      "y": 240
    }
  ],
  "edges": [
    {
      "from": "n0",
      "to": "n1"
    },
    {
      "from": "n1",
      "to": "n2"
    },
    {
      "from": "n2",
      "to": "n3"
    },
    {
      "from": "n3",
      "to": "n4",
      "label": "No"
    },
    {
      "from": "n4",
      "to": "n5"
    },
    {
      "from": "n5",
      "to": "n6"
    },
    {
      "from": "n6",
      "to": "n7"
    },
    {
      "from": "n3",
      "to": "n7",
      "label": "Yes"
    }
  ]
}
```

1. **Snapshot.** The export service commits a version. It builds a key from the version manifest, renderer version, print options and printed metadata. A different owner changes the key.
2. **Queue.** A normal request can reuse a completed file or join matching work in progress. New work waits for a slot. The default is three simultaneous renders.
3. **Worker.** `WorkerRenderer` moves printing off the server thread. The renderer checks source hashes, flattens annotations into images and prints HTML through Playwright. Maps stay vector graphics.
4. **Delivery.** The PDF pass fixes dates, tag identifiers and bookmark titles. The server stores the file by key. The tray shows the completed job and its download link.

## Where do the two requests meet?

Both routes translate HTTP into service calls. Services decide what is allowed and when. A **port** names an operation a service needs. An **adapter** implements it. `apps/server/src/app.ts` supplies those implementations.

| Service decision | Port | Adapter |
| --- | --- | --- |
| Admit a writing request | `AiPort` | `ClaudeCliAdapter` or `FakeAiAdapter` |
| Render a queued version | `Renderer` | `WorkerRenderer` |
| Save accepted text | `DocFiles` | `FsDocFiles` |

Accept starts the ordinary save path. The browser sends Markdown and its base revision. Equal bytes make a retry harmless. If another tab saved different text first, the service preserves the rejected draft as a conflict version and returns HTTP 409. A successful write replaces the file and advances the revision.

## Where to read next

| Directory | Responsibility |
| --- | --- |
| `apps/web` | Editor state, review card and export tray |
| `apps/server` | Routes, services, adapters and print worker |
| `packages/contracts` | Shared request and response schemas |
| `packages/markdown` | Editor conversion and writing checks |
| `packages/annotate` | Tools and image composition |
| `packages/flow` | Graph validation, layout and drawing |
