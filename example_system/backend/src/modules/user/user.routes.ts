import { Router } from "express"
import multer from "multer"

import { requireAuth } from "../../lib/auth"
import {
    getMyProfileHandler,
    getUserByCodeHandler,
} from "./user-info.handlers"

import { updateAvatarHandler } from "./update-avatar.handler"
import { updateUserInfoHandler } from "./update-user-info.handler"
import { updateProfileInfoStartHandler } from "./update-profile-info-start.handler"
import { updateProfileInfoVerifyHandler } from "./update-profile-info-verify.handler"

const router = Router()

const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
        fileSize: 10 * 1024 * 1024,
    },
})

// get profile của mình
router.get("/profile", requireAuth, getMyProfileHandler)

// get profile theo id
router.get("/:code", requireAuth, getUserByCodeHandler)

router.put(
    "/avatar",
    requireAuth,
    upload.single("avatar"),
    updateAvatarHandler
)

router.post(
    "/me/contact-verification/start",
    requireAuth,
    updateProfileInfoStartHandler
)
router.post(
    "/me/contact-verification/verify",
    requireAuth,
    updateProfileInfoVerifyHandler
)
router.patch("/me", requireAuth, updateUserInfoHandler)

export default router
