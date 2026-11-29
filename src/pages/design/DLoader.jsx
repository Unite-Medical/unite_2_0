export function DLoader() {
  return (
    <div role="status" aria-live="polite" style={{ position: 'fixed', inset: 0, zIndex: 100, display: 'grid', placeItems: 'center', background: '#0b211b' }}>
      <style>{'@keyframes dl-ldr{0%{transform:translateX(-110%)}100%{transform:translateX(260%)}}@media (prefers-reduced-motion:reduce){.dl-ldr-bar{animation:none!important;transform:none!important;width:100%!important}}'}</style>
      <div style={{ display: 'grid', gap: 22, justifyItems: 'center' }}>
        <img src="/images/mobile-v1/logo.webp" alt="" style={{ height: 40, width: 'auto', filter: 'brightness(0) invert(1)' }} />
        <span style={{ display: 'block', width: 148, height: 2, borderRadius: 2, overflow: 'hidden', background: 'rgba(255,255,255,.14)' }}>
          <span className="dl-ldr-bar" style={{ display: 'block', width: '40%', height: '100%', background: '#9dd8bd', animation: 'dl-ldr 1.1s cubic-bezier(.6,0,.3,1) infinite' }} />
        </span>
        <span style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' }}>Loading Unite Medical</span>
      </div>
    </div>
  );
}
