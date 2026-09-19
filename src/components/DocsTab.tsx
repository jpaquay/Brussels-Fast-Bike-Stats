import React, { useEffect } from 'react';
import { openApiSpec } from '../data/swaggerDocs';

export function DocsTab({ isDark, cardBgClass }: { isDark: boolean; cardBgClass: string }) {
  useEffect(() => {
    // Dynamically load Swagger UI bundle JS and CSS
    const linkId = 'swagger-ui-css';
    if (!document.getElementById(linkId)) {
      const link = document.createElement('link');
      link.id = linkId;
      link.rel = 'stylesheet';
      link.href = 'https://unpkg.com/swagger-ui-dist@5.11.0/swagger-ui.css';
      document.head.appendChild(link);
    }

    const scriptId = 'swagger-ui-bundle-js';
    if (!document.getElementById(scriptId)) {
      const script = document.createElement('script');
      script.id = scriptId;
      script.src = 'https://unpkg.com/swagger-ui-dist@5.11.0/swagger-ui-bundle.js';
      script.onload = () => {
        const presetScript = document.createElement('script');
        presetScript.src = 'https://unpkg.com/swagger-ui-dist@5.11.0/swagger-ui-standalone-preset.js';
        presetScript.onload = () => initSwagger();
        document.head.appendChild(presetScript);
      };
      document.head.appendChild(script);
    } else {
      initSwagger();
    }

    function initSwagger() {
      if ((window as any).SwaggerUIBundle) {
        (window as any).SwaggerUIBundle({
          spec: openApiSpec,
          dom_id: '#swagger-ui-spa-container',
          deepLinking: true,
          presets: [
            (window as any).SwaggerUIBundle.presets.apis,
            (window as any).SwaggerUIStandalonePreset
          ],
          layout: "StandaloneLayout"
        });
      }
    }
  }, []);

  const swaggerThemeCss = isDark ? `
    .swagger-ui { color: #f8fafc !important; }
    .swagger-ui .info .title { color: #38bdf8 !important; }
    .swagger-ui .info p, .swagger-ui .info li { color: #cbd5e1 !important; }
    .swagger-ui .scheme-container { background: #0f172a !important; border: 1px solid rgba(255,255,255,0.1) !important; box-shadow: none !important; }
    .swagger-ui .opblock { border-radius: 12px !important; }
    .swagger-ui .opblock .opblock-summary-method { border-radius: 8px !important; font-weight: 800 !important; }
    .swagger-ui select { background: #1e293b !important; color: #fff !important; border: 1px solid #334155 !important; }
    .swagger-ui label { color: #cbd5e1 !important; }
    .swagger-ui table thead tr th { color: #cbd5e1 !important; }
    .swagger-ui .opblock-description-wrapper p { color: #cbd5e1 !important; }
  ` : `
    .swagger-ui { color: #0f172a !important; }
    .swagger-ui .info .title { color: #0284c7 !important; }
    .swagger-ui .info p, .swagger-ui .info li { color: #334155 !important; }
    .swagger-ui .scheme-container { background: #f8fafc !important; border: 1px solid #cbd5e1 !important; box-shadow: none !important; }
    .swagger-ui .opblock { border-radius: 12px !important; box-shadow: 0 1px 3px rgba(0,0,0,0.05) !important; }
    .swagger-ui .opblock .opblock-summary-method { border-radius: 8px !important; font-weight: 800 !important; }
    .swagger-ui select { background: #ffffff !important; color: #0f172a !important; border: 1px solid #cbd5e1 !important; }
    .swagger-ui label { color: #1e293b !important; }
    .swagger-ui table thead tr th { color: #1e293b !important; }
    .swagger-ui .opblock-description-wrapper p { color: #334155 !important; }
  `;

  return (
    <div className={`flex-1 border rounded-3xl p-6 relative overflow-hidden flex flex-col transition-colors ${cardBgClass} min-h-[700px] overflow-y-auto custom-scrollbar`}>
      <style>{swaggerThemeCss}</style>
      <div className="flex justify-between items-center pb-4 border-b border-slate-500/20 mb-6">
        <div>
          <h2 className="text-xl font-bold text-emerald-600 dark:text-emerald-400">Brussels Mobility Open Data & Platform API (/docs)</h2>
          <p className="text-xs text-slate-700 dark:text-slate-300 font-medium mt-0.5">Interactive OpenAPI 3.0 specification for Brussels bike counters, live weather, and Gracq AI routes</p>
        </div>
        <a 
          href="/api-docs/openapi.json" 
          target="_blank" 
          rel="noreferrer" 
          className="px-3 py-1.5 bg-blue-500/20 text-blue-700 dark:text-blue-400 border border-blue-500/30 font-bold text-xs rounded-xl hover:bg-blue-500/30 transition-all"
        >
          Download openapi.json &rarr;
        </a>
      </div>

      <div id="swagger-ui-spa-container" className={`flex-1 rounded-2xl p-4 border transition-colors ${isDark ? 'bg-slate-900 border-white/10 text-white' : 'bg-white border-slate-200 text-slate-900 shadow-sm'}`} />
    </div>
  );
}
