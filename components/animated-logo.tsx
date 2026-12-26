/**
 * The Befound wordmark building itself letter by letter, then fading and starting again, forever.
 * People who prefer reduced motion get the still logo instead.
 * The video is black on white, so `multiply` lets it sit on any light background.
 */
export function AnimatedLogo({ size = 132 }: { size?: number }) {
  return (
    <div className="logo-anim" style={{ width: size, height: size }} role="img" aria-label="befound">
      <video
        src="/logo-loop.mp4"
        poster="/logo-stacked-black.png"
        autoPlay
        muted
        loop
        playsInline
        preload="auto"
        aria-hidden="true"
      />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/logo-stacked-black.png" alt="" aria-hidden="true" />
    </div>
  )
}
