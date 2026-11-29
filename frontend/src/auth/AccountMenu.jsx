import { useEffect, useId, useRef, useState } from "react";
import { useAuth } from "./authContext.js";
import { initialsOf } from "./authLogic.js";

/** Compact account chip for the top bar: shows who is signed in and offers Sign out. */
export default function AccountMenu() {
  const auth = useAuth();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const root = useRef(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return undefined;
    const close = (event) => { if (!root.current?.contains(event.target)) setOpen(false); };
    const onKey = (event) => { if (event.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("pointerdown", close); document.removeEventListener("keydown", onKey); };
  }, [open]);

  if (!auth || auth.status !== "authenticated" || !auth.user) return null;
  const { user, logout } = auth;

  return (
    <div className="vxAcct" ref={root}>
      <button type="button" className="vxAcct__chip" aria-haspopup="menu" aria-expanded={open} aria-controls={menuId}
        title={`Signed in as ${user.name}`} onClick={() => setOpen((value) => !value)}>
        <span className="vxAcct__avatar" aria-hidden="true">{initialsOf(user.name)}</span>
        <span className="vxAcct__sr">Account menu for {user.name}</span>
      </button>
      {open && (
        <div className="vxAcct__menu" id={menuId} role="menu">
          <div className="vxAcct__who">
            <strong>{user.name}</strong>
            <span>{user.email}</span>
          </div>
          <button type="button" role="menuitem" className="vxAcct__out" disabled={busy}
            onClick={async () => { setBusy(true); await logout(); }}>Sign out</button>
        </div>
      )}
    </div>
  );
}
