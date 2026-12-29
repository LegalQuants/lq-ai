import { sveltekit } from '@sveltejs/kit/vite';
import { defaultClientConditions, defineConfig } from 'vite';
import { resolveBuildInfo } from './scripts/build-info.js';
import { resolveThirdPartyNotices } from './scripts/third-party-notices.js';

import { viteStaticCopy } from 'vite-plugin-static-copy';

const backendTarget = process.env.WEBUI_BACKEND_URL || 'http://localhost:8080';
const buildInfo = resolveBuildInfo();

// Drop these calls from production bundles, workers included: they can print chat
// and document content. Vite 8 ignores the old `esbuild.pure` setting for this.
const treeshake = {
	manualPureFunctions:
		process.env.ENV === 'dev' ? [] : ['console.log', 'console.debug', 'console.error']
};

const { notices, licensesText } = await resolveThirdPartyNotices();

export default defineConfig({
	resolve: {
		// Setting this replaces Vite's defaults, so include them.
		conditions: ['onnxruntime-web-use-extern-wasm', ...defaultClientConditions]
	},
	plugins: [
		sveltekit(),
		{
			name: 'third-party-licenses',
			apply: 'build',
			generateBundle() {
				this.emitFile({
					type: 'asset',
					fileName: 'THIRD_PARTY_LICENSES.txt',
					source: licensesText
				});
			}
		},
		viteStaticCopy({
			targets: [
				{ src: 'node_modules/chart.js/dist/chart.umd.min.js', dest: 'visualizations' },
				{ src: 'node_modules/dompurify/dist/purify.min.js', dest: 'visualizations' },
				{ src: 'node_modules/chart.js/LICENSE.md', dest: 'licenses/visualizations/chartjs' },
				{ src: 'node_modules/dompurify/LICENSE', dest: 'licenses/visualizations/dompurify' },
				{
					src: 'src/lib/encryption/vendor/THIRD_PARTY_LICENSES.txt',
					dest: 'licenses/encryption'
				},
				{
					src: ['node_modules/@novnc/novnc/docs/LICENSE*', 'node_modules/@novnc/novnc/AUTHORS'],
					dest: 'licenses/novnc'
				},
				{
					src: 'node_modules/onnxruntime-web/dist/*.jsep.*',

					dest: 'wasm'
				},
				{
					src: 'node_modules/pdfjs-dist/wasm/*',
					dest: 'wasm'
				}
			]
		})
	],
	define: {
		APP_VERSION: JSON.stringify(process.env.npm_package_version),
		APP_BUILD_HASH: JSON.stringify(buildInfo.hash),
		APP_BUILD_CHANNEL: JSON.stringify(buildInfo.channel),
		APP_LICENSES: JSON.stringify(notices),
		// LQ.AI: the release number for the attribution line (src/lib/lq-ai/version.ts).
		// The release workflow passes it as the LQ_AI_VERSION build argument.
		LQ_AI_VERSION: JSON.stringify(process.env.LQ_AI_VERSION || '')
	},
	build: {
		target: 'es2022',
		sourcemap: true,
		rolldownOptions: { treeshake }
	},
	optimizeDeps: {
		rolldownOptions: { transform: { target: 'es2022' } }
	},
	server: {
		proxy: {
			'/api': {
				target: backendTarget,
				changeOrigin: true,
				ws: true
			},
			'/ollama': {
				target: backendTarget,
				changeOrigin: true
			},
			'/openai': {
				target: backendTarget,
				changeOrigin: true
			},
			'/oauth': {
				target: backendTarget,
				changeOrigin: true
			},
			'/ws': {
				target: backendTarget,
				changeOrigin: true,
				ws: true
			}
		}
	},
	worker: {
		format: 'es',
		rolldownOptions: { treeshake }
	}
});
