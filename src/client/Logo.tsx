export function Logo({ size = 28 }: { size?: number }) {
  return <img className="brand-mark" src="/mark.svg" width={size} height={size} alt="" />;
}
