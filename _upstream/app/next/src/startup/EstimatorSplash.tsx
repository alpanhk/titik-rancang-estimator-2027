import "./EstimatorSplash.css";

type EstimatorSplashProps = {
  /** Actual progress, from 0 to 100. Use null when the total is unknown. */
  progress: number | null;
  message?: string;
  systemMessage?: string;
  onReplay?: () => void;
};

const stages = [
  ["Menyiapkan ruang kerja...", "Initializing... | Loading modules"],
  ["Memuat pustaka estimasi...", "Loading... | Estimation library"],
  ["Menyelaraskan konfigurasi...", "Finalizing... | Checking settings"],
  ["Ruang kerja siap.", "Ready... | All modules loaded"],
];

export function EstimatorSplash({
  progress, message, systemMessage, onReplay,
}: EstimatorSplashProps) {
  const value = progress !== null && Number.isFinite(progress)
    ? Math.min(100, Math.max(0, progress)) : undefined;
  const percent = value ?? 0;
  const ready = percent === 100;
  const stage = ready ? 3 : percent >= 96 ? 2 : percent >= 91 ? 1 : 0;
  const caption = message ?? stages[stage][0];
  const system = systemMessage ?? stages[stage][1];

  return (
    <main className="estimator-splash" aria-labelledby="estimator-title">
      <div className="es-art" aria-hidden="true" />
      <header className="es-heading">
        <div className="es-brand"><span>Titik Rancang Studio.</span></div>
        <h1 id="estimator-title">Estimator</h1>
        <p className="es-version">Versi 2027</p>
        <p className="es-description">Perangkat lunak estimasi<br />&amp; perencanaan</p>
      </header>
      <div className="es-model" aria-hidden="true" />

      <footer className="es-footer">
        {/* The original art already shows both initial messages. Only paint changes. */}
        <p className="es-caption" role="status" data-original={caption === stages[0][0]}>
          <span>{caption}</span>
        </p>
        <div
          className="es-track"
          role="progressbar"
          aria-label="Memuat ruang kerja Estimator"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={value === undefined ? undefined : Math.floor(value)}
          aria-valuetext={value === undefined ? caption : undefined}
        >
          <div className="es-fill" style={value === undefined ? undefined : {
            transform: "scaleX(" + value / 100 + ")",
          }} />
        </div>
        <div className="es-system" data-original={system === stages[0][1] && !ready}>
          <span lang="en">{system}</span>
          {ready && onReplay && (
            <button type="button" onClick={onReplay} aria-label="Ulangi proses pemuatan">
              <svg viewBox="0 0 20 20" aria-hidden="true">
                <path d="M16 7a6.5 6.5 0 1 0 .5 4M16 3v4h-4" />
              </svg>
              Ulangi
            </button>
          )}
        </div>
        <p className="es-copyright">
          © 2026 Titik Rancang Studio. Semua Hak Cipta Dilindungi Undang-Undang.
        </p>
      </footer>
    </main>
  );
}
