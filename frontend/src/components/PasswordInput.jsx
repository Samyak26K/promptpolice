import { useState } from "react";
import { Eye, EyeOff } from "lucide-react";

/** Password field with a show/hide button. Takes the same props as <input>. */
export default function PasswordInput({ style, className = "input", ...props }) {
  const [shown, setShown] = useState(false);
  return (
    <span className="pw-field" style={style ? { height: style.height } : undefined}>
      <input {...props} className={className} style={style} type={shown ? "text" : "password"} />
      <button type="button" className="pw-eye" onClick={() => setShown(!shown)}
        aria-label={shown ? "Hide password" : "Show password"} aria-pressed={shown} title={shown ? "Hide password" : "Show password"}>
        {shown ? <EyeOff size={16} /> : <Eye size={16} />}
      </button>
    </span>
  );
}
