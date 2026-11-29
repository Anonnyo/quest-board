# Quest Board

A personal to-do board styled as a sci-fi quest log. Plain HTML, CSS and JavaScript, with no build step.

## Files

| File | What it does |
| --- | --- |
| `index.html` | Page layout, icon sprite, add/edit dialog |
| `style.css` | Space theme, card shapes, legendary border, animations, phone layout |
| `app.js` | State, XP/levels/streak, rendering, effects, starfield, Export/Import |
| `tasks.json` | The quest list the app pulls in on every load |

## How the data works

- On load the app fetches `tasks.json` and **merges** it into the board saved in your browser (`localStorage`).
- Your own edits (add, edit, complete, delete) are stored in `localStorage` only.
- **Export** downloads your whole board (quests, XP, history) as JSON. **Import** on another device replaces that board with it.
  Importing a plain quest list (like `tasks.json`) merges it instead.

### Updating `tasks.json` (e.g. nightly by Claude)

Each quest looks like this:

```json
{
  "id": "unique-kebab-id",
  "title": "Quest title",
  "why": "One-line reason",
  "notes": "Optional details",
  "category": "main | side | daily | people",
  "priority": "high | medium | low",
  "legendary": false,
  "rev": 1
}
```

Merge rules:

- **New `id`** → added to the board.
- **Same `id`, higher `rev`** → title/why/notes/category/priority/legendary are updated. Progress is kept.
- **`"removed": true` with a higher `rev`** → removed from the board.
- Quests you deleted on a device are never re-added there.
- Edit a quest without bumping `rev` and nothing changes for devices that already have it.

Bump `updated` at the top of the file too; it shows in the footer.

## XP rules

- High 50 XP, Medium 30, Low 15. Legendary quests give triple XP. An optional `"xp": <number>` overrides the base value.
- Level *n* needs `100 + 50 × (n − 1)` XP to clear.
- The streak counts consecutive days with at least one completed quest.
- Dailies reset at local midnight.
- At most 2 legendary quests can be active at once.

## Run locally

```
python -m http.server 8000
```

Then open http://localhost:8000. Opening `index.html` directly also works, but it uses a built-in copy of the starting quests instead of `tasks.json`.
