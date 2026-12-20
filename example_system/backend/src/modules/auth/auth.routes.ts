import { Router } from "express"
import { requireAuth } from "../../lib/auth"
import { registerStartHandler } from "./handlers/register/register-start.handler"
import { registerVerifyHandler } from "./handlers/register/register-verify.handler"
import { registerHandler } from "./handlers/register/register.handler"
import { forgotStartHandler } from "./handlers/password/forgot-password-start.handler"
import { forgotVerifyHandler } from "./handlers/password/forgot-password-verify.handler"
import { forgotResetHandler } from "./handlers/password/forgot-password-reset.handler"
import { loginHandler } from "./handlers/login-logout/login.handler"
import { refreshHandler } from "./handlers/auth-sessions/refresh.handler"
import { logoutHandler } from "./handlers/login-logout/logout.handler"
import { changePasswordHandler } from "./handlers/password/change-password.handler"
import { getAuthSessionsHandler } from "./handlers/auth-sessions/get-auth-sesions.handler"
import { revokeOtherAuthSessionsHandler } from "./handlers/auth-sessions/revoke-all-other-auth-sessions.handler"
import { revokeAuthSessionHandler } from "./handlers/auth-sessions/revoke-auth-session.handler"

const router = Router()

router.post("/register/start", registerStartHandler)
router.post("/register/verify", registerVerifyHandler)
router.post("/register", registerHandler)

router.post("/forgot/start", forgotStartHandler)
router.post("/forgot/verify", forgotVerifyHandler)
router.post("/forgot/reset", forgotResetHandler)

router.post("/login", loginHandler)
router.post("/refresh", refreshHandler)
router.post("/logout", logoutHandler)

router.get("/sessions", requireAuth, getAuthSessionsHandler)
router.delete("/sessions/others", requireAuth, revokeOtherAuthSessionsHandler)
router.delete("/sessions/:sessionId", requireAuth, revokeAuthSessionHandler)

router.put("/password", requireAuth, changePasswordHandler)

export default router