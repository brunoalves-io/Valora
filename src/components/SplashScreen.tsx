// TSX · SplashScreen.tsx · calm wait while the session or the companies load · React
import valoraLogo from "../assets/valora-logo.svg";

export function SplashScreen({ label }: { label: string }) {
  return (
    <div className="splash" role="status">
      <img src={valoraLogo} alt="" aria-hidden="true" />
      <p><span className="spinner" aria-hidden="true" />{label}</p>
    </div>
  );
}
