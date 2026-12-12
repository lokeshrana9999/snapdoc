# Rolling out SSO

The pilot decides whether we enforce single sign-on.

```snapdoc-flow
{
  "v": 1,
  "nodes": [
    {"id":"join","kind":"start","label":"Configure IdP","x":100,"y":80},
    {"id":"mail","kind":"step","label":"Map claims","x":300,"y":80},
    {"id":"ok","kind":"decision","label":"Pilot passed?","x":500,"y":80},
    {"id":"home","kind":"end","label":"Enforce SSO","x":700,"y":80},
    {"id":"retry","kind":"step","label":"Review claims","x":500,"y":240}
  ],
  "edges": [
    {"from":"join","to":"mail"},
    {"from":"mail","to":"ok"},
    {"from":"ok","to":"home","label":"Yes"},
    {"from":"ok","to":"retry","label":"No"},
    {"from":"retry","to":"mail"}
  ]
}
```

A second map, saved by a tool that does not pretty-print:

```snapdoc-flow
{"v":1,"nodes":[{"id":"a","kind":"start","label":"Draft","x":100,"y":80},{"id":"b","kind":"end","label":"Publish","x":300,"y":80}],"edges":[{"from":"a","to":"b"}]}
```

A newer Snapdoc wrote this one, so it stays exactly as written:

```snapdoc-flow
{"v":2,"nodes":[{"id":"a","kind":"start","label":"Draft","x":100,"y":80}],"edges":[],"layout":"radial"}
```

With extra info after the language it is an ordinary code block:

```snapdoc-flow title="x"
{"v":1,"nodes":[],"edges":[]}
```

And a plain JSON fence is untouched:

```json
{"v": 1}
```
