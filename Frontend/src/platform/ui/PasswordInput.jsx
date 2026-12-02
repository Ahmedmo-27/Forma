import { forwardRef, useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import { Input } from "./Input";

export const PasswordInput = forwardRef(function PasswordInput(
  {
    showLabel = "Show password",
    hideLabel = "Hide password",
    ...props
  },
  ref
) {
  const [showPassword, setShowPassword] = useState(false);

  return (
    <Input
      ref={ref}
      {...props}
      type={showPassword ? "text" : "password"}
      rightElement={
        <button
          type="button"
          onClick={() => setShowPassword((prev) => !prev)}
          aria-label={showPassword ? hideLabel : showLabel}
          className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] text-[var(--platform-text-muted)] hover:text-[var(--platform-text-primary)] rounded cursor-pointer transition-colors"
        >
          {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
        </button>
      }
    />
  );
});
