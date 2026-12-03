<img src="icons/icon.svg" width="72" align="right" alt="">

# whiteboard

An infinite board to write and draw on, in the browser: a pen that follows your pen's
pressure, a highlighter, an eraser and a lasso, on paper that never ends. One static page,
no installation, no account; your boards stay in your browser.

**→ <https://ondrik.github.io/whiteboard/>**

## Using it

- **Draw** with the pen (`P`) or the highlighter (`H`); pick a colour and a width in the
  toolbar (the rainbow ring is any other colour). With a drawing tablet the line follows the
  pen's pressure; with a mouse, a fast line comes out a little thinner. A pen's eraser end
  erases.
- **Erase** (`E`) whole strokes by brushing over them.
- **Select** with the lasso (`S`): draw around strokes (those at least half inside are
  taken), then drag inside the dashed box to move them. `Delete` deletes them, `Ctrl+C` /
  `Ctrl+X` / `Ctrl+V` copy, cut and paste (also into another board), `Ctrl+D` duplicates,
  `Ctrl+A` selects everything. A colour picked while strokes are selected recolours them.
- **Move around**: scroll to pan (`Shift`+scroll sideways), `Ctrl`+scroll or pinch to zoom,
  or drag with the middle button, with `Space` held, or with the hand tool.
  `Ctrl+=` / `Ctrl+−` zoom, `Ctrl+0` is 100 %, `Shift+1` (*fit*) shows the whole board, or
  the selection.
- **Undo** `Ctrl+Z`, **redo** `Ctrl+Shift+Z` or `Ctrl+Y`.
- **Paper**: plain, dots, grid or lines (bottom right).
- **Boards** (☰): every board is kept in this browser and saved as you draw; rename one by
  clicking its name. *save .svg* (`Ctrl+S`) downloads the board as an SVG picture — it shows
  in any browser and on GitHub — with the board itself kept inside it, so that *open file…*
  can read it back.

It installs as an app (the browser's *install* button) and then starts without a network.

## Coming

Saving boards to a GitHub repository (as [meditor](https://github.com/meditor-app/meditor-app.github.io)
does for Markdown), then live sharing with a link (anyone with the link can edit, or only
those with a password, or read-only links).

## Development

No dependencies and no build: `index.html` loads the ES modules in `src/` as they are.

```sh
python3 -m http.server 8000     # then open http://localhost:8000/
node --test tests/*.test.js      # the tests (Node 20 or later)
```

See [CLAUDE.md](CLAUDE.md) for the rules the code keeps.
