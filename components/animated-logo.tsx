/**
 * The Befound wordmark building itself letter by letter.
 * - Default: plays once and holds on the full logo (sign-in and setup pages).
 * - `loop`: repeats the whole animation (build, hold, fade) for the app bar.
 * People who prefer reduced motion get the still logo instead.
 * The video is black on white, so `multiply` lets it sit on any light background.
 */
export function AnimatedLogo({ size = 132, loop = false }: { size?: number; loop?: boolean }) {
  return (
    <div className={loop ? 'logo-anim loop' : 'logo-anim'} style={{ width: size, height: size }} role="img" aria-label="befound">
      <video
        src={loop ? '/logo-loop.mp4' : '/logo-animation.mp4'}
        poster="/logo-stacked-black.png"
        autoPlay
        muted
        loop={loop}
        playsInline
        preload="auto"
        aria-hidden="true"
      />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/logo-stacked-black.png" alt="" aria-hidden="true" />
    </div>
  )
}
