// Screenshots for the Obsidian Community listing, from a made-up demo vault, in an isolated, hidden Obsidian.
//   OBSIDIAN_EXECUTABLE=/Applications/Obsidian.app/Contents/MacOS/Obsidian \
//   PROSE_TOOLKIT_PLAYWRIGHT_PACKAGE=<a package.json with Playwright installed> \
//   node tests/listing-screenshots.mjs <out-dir>
// Writes desktop-1..3.png (1200 × 800) and mobile-1..2.png (900 × 1600, Obsidian's own mobile layout).
// Each is captured at 2× and scaled down to the listing's exact size.
// Pattern: Obsidian-Better-Search/tests/listing-screenshots.mjs.
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { launchObsidian } from './obsidian-harness.mjs';

const OUT = process.argv[2];
if (!OUT) throw new Error('Usage: node tests/listing-screenshots.mjs <out-dir>');
mkdirSync(OUT, { recursive: true });

const NOTE = 'Interviews/Onboarding interviews.md';
const HIGHLIGHTS = 'Highlights for Onboarding interviews.md';
const DEMO_VAULT = {
	[NOTE]: `# Onboarding interviews

Five interviews with new team admins, March 2026.

## What we heard

Most admins invite their team in the first ten minutes. ==Nobody reads the welcome email; they look for one button that says what to do next.== Two people asked for a checklist they could share with their manager.

The import step causes the most doubt. ==People trust the import more when they see a preview of the first five rows.== Maya, an ops lead at a 30-person design studio, wants to know nothing breaks before she clicks Finish.

## Patterns

- Setup happens in short bursts between meetings.
- The second session decides whether a team stays. If the first project is empty, they rarely come back.
- Admins compare us to the spreadsheet they already keep.

## Next steps

Draft a shareable checklist and test the import preview with three of the five admins. ==Ship the checklist before the import work, because it needs no engineering time.==
`,
	'Interviews/Interview guide.md': '# Interview guide\n\n1. Walk me through the first day.\n2. What did you expect to happen next?\n',
	'Reading/Writing for busy readers.md': '# Writing for busy readers\n\nShorter sentences. One idea per paragraph. ==Make the next step obvious.==\n',
	'Weekly review.md': '# Weekly review\n\n- [x] Send interview summary\n- [ ] Book two more admins\n',
	'.obsidian/app.json': JSON.stringify({ livePreview: true, showInlineTitle: false }),
	'.obsidian/plugins/prose-toolkit/data.json': JSON.stringify({
		headlineText: 'Highlights from $NOTE_TITLE',
		outputFormat: 'bullets',
		autoCapitalize: true,
		createNewFile: true,
		addFootnotes: false,
	}),
};

const { page, close } = await launchObsidian({ files: DEMO_VAULT });
try {
	const session = await page.context().newCDPSession(page);
	let size = { width: 1200, height: 800 };
	const setSize = async (width, height) => {
		size = { width, height };
		await session.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: false });
	};
	// The pointer rests at the left end of the tab bar, away from content, tabs and tooltips.
	const shot = async (name, mouse = { x: 60, y: 12 }) => {
		await page.mouse.move(mouse.x, mouse.y);
		await page.waitForTimeout(700);
		await page.evaluate(() => document.querySelectorAll('.notice').forEach(n => n.remove()));
		const file = path.join(OUT, `${name}.png`);
		await page.screenshot({ path: file });
		execFileSync('sips', ['--resampleHeightWidth', String(size.height * (name.startsWith('mobile') ? 2 : 1)), String(size.width * (name.startsWith('mobile') ? 2 : 1)), file], { stdio: 'ignore' });
		console.log('Wrote', file);
	};
	const focusMain = () => page.evaluate(() => {
		window.activeWindow = window;
		window.activeDocument = document;
	});
	const openNote = (p, mode = 'source') => page.evaluate(async ({ notePath, mode }) => {
		const leaf = app.workspace.getLeavesOfType('markdown')[0] ?? app.workspace.getLeaf(true);
		await leaf.setViewState({ type: 'markdown', state: { file: notePath, mode, source: false } });
		app.workspace.setActiveLeaf(leaf, { focus: true });
	}, { notePath: p, mode });
	const setTheme = theme => page.evaluate(theme => { window.app.vault.setConfig('theme', theme); window.app.changeTheme(theme); }, theme);
	// Put the cursor inside a sentence of the note and run one of the plugin's editor commands on it.
	const runOnSentence = (sentence, command) => page.evaluate(({ sentence, command }) => {
		const view = window.app.workspace.getLeavesOfType('markdown')[0].view, editor = view.editor;
		const text = editor.getValue(), at = text.indexOf(sentence);
		if (at < 0) throw new Error('Sentence not found: ' + sentence);
		editor.setCursor(editor.offsetToPos(at + 5));
		return window.app.commands.commands['prose-toolkit:' + command].editorCallback(editor, view);
	}, { sentence, command });
	// Park the cursor on a plain line, so Live Preview renders every highlight.
	const parkCursor = line => page.evaluate(line => {
		const editor = window.app.workspace.getLeavesOfType('markdown')[0].view.editor;
		const index = editor.getValue().split('\n').findIndex(l => l.startsWith(line));
		editor.setCursor({ line: index, ch: editor.getLine(index).length });
	}, line);

	await setSize(1200, 800);
	await focusMain();
	// A throwaway vault has no Sync account: drop Sync's warning icon from the status bar.
	await page.evaluate(() => window.app.internalPlugins.getPluginById('sync')?.disable(true));
	await page.evaluate(() => { window.app.workspace.leftSplit.collapse(); window.app.workspace.rightSplit.collapse(); });
	await openNote(NOTE);
	await page.waitForTimeout(800);

	// Desktop 1: the note with its highlights on the left, the extracted highlights note on the right.
	// Extraction runs the plugin's own command. Only its environment is adjusted: the clipboard copy
	// stays inside the page (the system clipboard is never touched) and the new note opens in a split.
	await page.evaluate(async highlightsPath => {
		const plugin = window.app.plugins.getPlugin('prose-toolkit');
		const original = plugin.extractionEnvironment.bind(plugin);
		plugin.extractionEnvironment = () => ({
			...original(),
			writeClipboard: async () => {},
			openFile: async target => {
				const leaf = window.app.workspace.getLeaf('split', 'vertical');
				// Reading view: the note's operation marker is an HTML comment, hidden there.
				await leaf.openFile(window.app.vault.getAbstractFileByPath(target), { state: { mode: 'preview' } });
			},
		});
		// The command's own callback, awaited (executeCommandById does not wait for it).
		try { await window.app.commands.commands['prose-toolkit:shortcut-extract-highlights'].callback(); }
		finally { plugin.extractionEnvironment = original; }
		if (!window.app.vault.getAbstractFileByPath(highlightsPath)) throw new Error('No highlights note was created.');
	}, HIGHLIGHTS);
	await page.waitForTimeout(1000);
	await page.evaluate(() => {
		const leaf = window.app.workspace.getLeavesOfType('markdown')[0];
		window.app.workspace.setActiveLeaf(leaf, { focus: true });
	});
	await parkCursor('Five interviews');
	await shot('desktop-1');

	// Desktop 2: the command palette filtered to the plugin's sentence commands.
	await page.evaluate(() => window.app.commands.executeCommandById('command-palette:open'));
	const prompt = page.locator('.prompt-input');
	await prompt.waitFor({ state: 'visible' });
	await prompt.pressSequentially('sentence', { delay: 30 });
	await page.waitForTimeout(500);
	await shot('desktop-2');
	await page.keyboard.press('Escape');
	await page.waitForTimeout(300);

	// Desktop 3: dark mode, a sentence turned into a bold highlight with one command.
	await page.evaluate(() => {
		const leaves = window.app.workspace.getLeavesOfType('markdown');
		for (const leaf of leaves.slice(1)) leaf.detach();
	});
	await setTheme('obsidian');
	await openNote(NOTE);
	await page.waitForTimeout(500);
	await runOnSentence('The second session decides whether a team stays.', 'shortcut-bold-highlight-sentence');
	await page.waitForTimeout(300);
	await parkCursor('Five interviews');
	await shot('desktop-3');
	await setTheme('moonstone');

	// Mobile: Obsidian's own mobile layout at a phone's width, with a phone's touch media features.
	await page.evaluate(() => window.app.emulateMobile(true));
	await page.waitForFunction(() => document.body.classList.contains('is-mobile'), undefined, { timeout: 30000 });
	await setSize(450, 800);
	await session.send('Emulation.setEmulatedMedia', { features: [{ name: 'hover', value: 'none' }, { name: 'pointer', value: 'coarse' }] });
	await page.waitForTimeout(1500);
	await focusMain();
	await setTheme('moonstone');
	await page.evaluate(() => window.app.workspace.leftSplit.collapse());

	// Mobile 1: editing, the cursor in a sentence the highlight command just marked.
	await openNote(NOTE);
	await page.waitForTimeout(800);
	await runOnSentence('Setup happens in short bursts between meetings.', 'shortcut-highlight-sentence');
	await page.evaluate(() => window.app.workspace.getLeavesOfType('markdown')[0].view.editor.focus());
	await page.waitForTimeout(500);
	await shot('mobile-1', { x: 225, y: 4 });

	// Mobile 2: the extracted highlights note.
	await openNote(HIGHLIGHTS, 'preview');
	await page.waitForTimeout(800);
	await page.evaluate(() => document.activeElement?.blur());
	await shot('mobile-2', { x: 225, y: 4 });
	await page.evaluate(() => window.app.emulateMobile(false));
} finally {
	await close();
}
