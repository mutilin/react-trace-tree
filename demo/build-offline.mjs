// Copyright (c) 2026 Vadim Mutilin.
// Licensed under the MIT License.

import {mkdir, writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {build} from 'vite';

const root = fileURLToPath(new URL('.', import.meta.url));
const {output} = await build({
    root,
    base: './',
    publicDir: false,
    build: {
        write: false,
        modulePreload: false,
        cssCodeSplit: false,
        assetsInlineLimit: Infinity,
        rollupOptions: {output: {format: 'iife', inlineDynamicImports: true}},
    },
});

const html = output.find(file => file.fileName === 'index.html');
const script = output.find(file => file.type === 'chunk');
const style = output.find(file => file.fileName.endsWith('.css'));
if (!html || !script || !style || output.length !== 3 || script.imports.length || script.dynamicImports.length) {
    throw new Error('Expected one HTML page, one self-contained script, and one stylesheet');
}

let page = String(html.source);
const scriptTag = page.match(/<script\b[^>]*\bsrc="([^"]+)"[^>]*><\/script>/i);
const styleTag = page.match(/<link\b[^>]*\brel="stylesheet"[^>]*\bhref="([^"]+)"[^>]*>/i);
if (scriptTag?.[1] !== `./${script.fileName}` || styleTag?.[1] !== `./${style.fileName}` || !page.includes('</body>')) {
    throw new Error('The generated HTML does not reference the expected demo assets');
}

// Escape raw-text closing tags, including ones that might occur in embedded source.
page = page.replace(scriptTag[0], '')
    .replace(styleTag[0], () => `<style>${String(style.source).replace(/<\/style/gi, '<\\/style')}</style>`);
if (/<(?:script|link)\b[^>]*\b(?:src|href)\s*=/i.test(page)) {
    throw new Error('Unexpected external script or stylesheet in the offline demo');
}
// Run as a classic script after the mount node is available, including under file://.
page = page.replace('</body>', () => `<script>${script.code.replace(/<\/script/gi, '<\\/script')}</script></body>`);

const directory = new URL('./dist-offline/', import.meta.url);
const destination = new URL('index.html', directory);
await mkdir(directory, {recursive: true});
await writeFile(destination, page, 'utf8');
console.log(`Wrote ${fileURLToPath(destination)}`);
