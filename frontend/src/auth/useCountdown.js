import { useEffect, useState } from "react";

/** Whole-second countdown for "Resend code in 0:27". `restart(n)` begins a new run. */
export default function useCountdown(initialSeconds = 0) {
  const [seconds, setSeconds] = useState(Math.max(0, Math.ceil(initialSeconds)));
  useEffect(() => {
    if (seconds <= 0) return undefined;
    const timer = setTimeout(() => setSeconds((value) => Math.max(0, value - 1)), 1000);
    return () => clearTimeout(timer);
  }, [seconds]);
  return { seconds, restart: (next) => setSeconds(Math.max(0, Math.ceil(Number(next) || 0))) };
}
