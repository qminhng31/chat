import { Router } from "express";

import { requireAuth } from "../../lib/auth";
import { requireAdmin } from "../../lib/requireAdmin";
import { upload } from "../../lib/upload";

import { adminAddListingHandler } from "./handlers/admin/admin-add-listing.handler";
import { adminGetListingsHandler } from "./handlers/admin/admin-get-listings.handler";

const router = Router();

router.use(requireAuth);
router.use(requireAdmin);

// base: /api/admin/

router.get(
  "/listings",
  adminGetListingsHandler
);

router.post("/listings",
  upload.fields([
    { name: "image", maxCount: 1 },
    { name: "paymentInfoImage", maxCount: 1 },
  ]),
  adminAddListingHandler
);

export default router;