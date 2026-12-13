# Set up single sign-on

Open Settings and select Security. Enable single sign-on, enter the identity provider URL, and save your changes. Test the connection before inviting your team.

```snapdoc-flow
{
  "v": 1,
  "nodes": [
    {"id":"join","kind":"start","label":"Configure IdP","x":100,"y":80},
    {"id":"mail","kind":"step","label":"Map claims","x":300,"y":80},
    {"id":"ok","kind":"decision","label":"Pilot passed?","x":500,"y":80},
    {"id":"home","kind":"end","label":"Enforce SSO","x":700,"y":80},
    {"id":"retry","kind":"step","label":"Review claims","x":100,"y":240},
    {"id":"contact_support","kind":"step","label":"Contact support","x":300,"y":240}
  ],
  "edges": [
    {"from":"join","to":"mail"},
    {"from":"mail","to":"ok"},
    {"from":"ok","to":"home","label":"Yes"},
    {"from":"ok","to":"retry","label":"No"},
    {"from":"retry","to":"mail"},
    {"from":"ok","to":"contact_support","label":"Needs help"}
  ]
}
```
