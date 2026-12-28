import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Bundle the shipping primitive into an isolated fixture, without an app build
// or access to user projects. Keep the nested shadow roots used by the app.
// Development Lexical also throws for a state that the app never notices. With
// `isProduction`, the fixture has the app's Lexical and error handling.
export async function createSceneEditorBrowserFixture({
  entryPoint = "src/primitives/lexicalSceneDocumentEditor.js",
  className = "LexicalSceneDocumentEditorElement",
  tagName = "rvn-lexical-scene-document-editor",
  isProduction = false,
} = {}) {
  const directory = await mkdtemp(join(tmpdir(), "rvn-scene-editor-"));
  try {
    const bundle = join(directory, "editor.js");
    execFileSync("bun", [
      "build",
      entryPoint,
      "--target",
      "browser",
      ...(isProduction ? ["--production"] : []),
      "--outfile",
      bundle,
    ]);
    const assets = new Map([
      ["/editor.js", await readFile(bundle, "utf8")],
      [
        "/ui.js",
        await readFile(
          "node_modules/@rettangoli/ui/dist/rettangoli-iife-ui.min.js",
          "utf8",
        ),
      ],
      ["/theme.css", await readFile("static/public/theme.css", "utf8")],
    ]);
    const html = `<!doctype html>
<link rel="stylesheet" href="/theme.css"><script src="/ui.js"></script>
<body style="margin:40px"><textarea id="clipboard" aria-label="Clipboard test source"></textarea><div id="host"></div>
<script type="module">
import * as fixtureModule from '/editor.js';
window.fixtureModule = fixtureModule;
customElements.define('${tagName}', fixtureModule.${className});
const wrapper = document.createElement('div');
document.querySelector('#host').attachShadow({mode:'open'}).append(wrapper);
window.owner = document.createElement('${tagName}');
wrapper.attachShadow({mode:'open'}).append(window.owner);
${isProduction ? "" : "window.owner.editor._onError = error => { throw error; };"}
window.pastedText = [];
window.owner.refs.editor.addEventListener('paste', event => window.pastedText.push(event.clipboardData.getData('text/plain')), true);
</script>`;
    return {
      async newPage(browser) {
        const page = await browser.newPage();
        page.setDefaultTimeout(5000);
        const errors = [];
        page.on("pageerror", (error) => errors.push(error.message));
        await page.route("https://fixture.test/**", (route) => {
          const path = new URL(route.request().url()).pathname;
          return route.fulfill({
            contentType: path.endsWith(".js")
              ? "text/javascript"
              : path.endsWith(".css")
                ? "text/css"
                : "text/html",
            body: assets.get(path) ?? html,
          });
        });
        await page.goto("https://fixture.test/");
        await page.waitForFunction(() => window.owner?.editor);
        return { page, errors };
      },
      async close() {
        await rm(directory, { recursive: true, force: true });
      },
    };
  } catch (error) {
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
}

// A slow computer can still be at work when a fixed time is over. Wait until the
// page has also drawn a few times and run its timers.
export async function waitForEditor(page, time) {
  await page.waitForTimeout(time);
  await page.evaluate(async () => {
    for (let frame = 0; frame < 3; frame += 1) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
    }
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

// Makes Chromium treat the next deleteSurroundingText like Android's browser.
// That one gives the delete input no target range and selects the text instead.
// It also sends `input` when the page made the edit itself.
// Afterwards it puts the caret at `offset`, also when the page made the edit
// itself, and takes the end of the text in front of that place. From version 147
// (`isNewWebView`), it takes the offset where the page has put the caret.
// With `isPageBusy`, the next input comes before the page's timers.
//
// `next` is what comes right after that: the keyboard's `{ text }` or key,
// `{ set }` with properties that the page gives the editor, `{ undoneLines }`, or
// "blur" when the editor loses the focus. It can be a list. `window.isCaretLost` tells whether the
// editor or the browser put the caret in a variable, or behind one without text.
// Android then closes the keyboard.
export async function expectAndroidDelete(
  page,
  { offset, next, isNewWebView = false, isPageBusy = false },
) {
  await page.evaluate(
    ({ offset, next, isNewWebView, isPageBusy }) => {
      const { editor } = window.owner.refs;
      const { getTargetRanges } = InputEvent.prototype;
      const getSelection = () => editor.getRootNode().getSelection();
      const isLost = (node, offset) =>
        node.nodeType === Node.TEXT_NODE
          ? !node.parentElement.isContentEditable
          : node.childNodes[offset - 1]?.matches?.(".mention-chip") === true;
      // Browsers count a gap between two lines as two characters.
      const getPageOffset = () => {
        const { anchorNode, anchorOffset } = getSelection();
        let start = 0;
        for (const line of editor.children) {
          if (line.contains(anchorNode)) {
            const range = document.createRange();
            range.setStart(line, 0);
            range.setEnd(anchorNode, anchorOffset);
            const breaks = range.cloneContents().querySelectorAll("br");
            return start + range.toString().length + breaks.length;
          }
          start += line.textContent.length + 2;
        }
        return undefined;
      };
      // This runs when the page has changed its text.
      let pageOffset;
      const observer = new MutationObserver(() => {
        observer.disconnect();
        pageOffset = getPageOffset();
      });
      const placeCaret = () => {
        let remaining = (isNewWebView ? pageOffset : undefined) ?? offset;
        for (const line of editor.children) {
          const walker = document.createTreeWalker(line);
          while (walker.nextNode()) {
            const node = walker.currentNode;
            if (node.nodeName === "BR" && line.textContent !== "") {
              remaining -= 1;
            } else if (node.nodeType === Node.TEXT_NODE && node.length > 0) {
              if (remaining <= node.length) {
                window.isCaretLost ||= isLost(node, remaining);
                getSelection().collapse(node, remaining);
                return;
              }
              remaining -= node.length;
            }
          }
          remaining -= 2;
        }
      };
      const dispatchKey = (key) =>
        editor.dispatchEvent(
          new KeyboardEvent("keydown", {
            ...key,
            bubbles: true,
            cancelable: true,
            composed: true,
          }),
        );
      const sendNext = (next) => {
        if (next === "blur") {
          window.owner.blurEditor();
        } else if (next.set) {
          // What autosave reads at that moment.
          window.linesSnapshot = window.owner.getLinesSnapshot?.();
          Object.assign(window.owner, next.set);
        } else if (next.undoneLines) {
          window.owner.replaceLines(next.undoneLines);
        } else if (next.text) {
          dispatchKey({ key: "Unidentified", keyCode: 229 });
          const { anchorNode, anchorOffset } = getSelection();
          const isAllowed = editor.dispatchEvent(
            new InputEvent("beforeinput", {
              inputType: "insertText",
              data: next.text,
              targetRanges: [
                new StaticRange({
                  startContainer: anchorNode,
                  startOffset: anchorOffset,
                  endContainer: anchorNode,
                  endOffset: anchorOffset,
                }),
              ],
              bubbles: true,
              cancelable: true,
              composed: true,
            }),
          );
          if (isAllowed) {
            document.execCommand("insertText", false, next.text);
          }
        } else {
          dispatchKey(next);
        }
      };

      window.isCaretLost = false;
      window.addEventListener(
        "beforeinput",
        (event) => {
          const [range] = getTargetRanges.call(event);
          getSelection().setBaseAndExtent(
            range.startContainer,
            range.startOffset,
            range.endContainer,
            range.endOffset,
          );
          event.getTargetRanges = () => [];
          observer.observe(editor, {
            characterData: true,
            childList: true,
            subtree: true,
          });
          setTimeout(async () => {
            editor.dispatchEvent(
              new InputEvent("input", {
                inputType: "deleteContentBackward",
                bubbles: true,
                composed: true,
              }),
            );
            // All of the page's answers to that come before the caret.
            for (let step = 0; step < 10; step += 1) {
              await Promise.resolve();
            }
            const { anchorNode, anchorOffset } = getSelection();
            window.isCaretLost = isLost(anchorNode, anchorOffset);
            placeCaret();
            const sendAll = () => [next ?? []].flat().forEach(sendNext);
            if (isPageBusy) {
              sendAll();
              return;
            }
            // The page is drawn once before the keyboard goes on.
            requestAnimationFrame(() => setTimeout(sendAll, 0));
          }, 0);
        },
        { capture: true, once: true },
      );
    },
    { offset, next, isNewWebView, isPageBusy },
  );
}
