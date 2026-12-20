import { Router } from "express";
import { requireAuth } from "../../lib/auth";
import { submitBookingRequestHandler } from "./handlers/submit-booking-request.handler";
import { submitHoldRequestHandler } from "./handlers/submit-hold-request.handler";
import { getRequestsHandler } from "./handlers/get-requests.handler";

const router = Router();

router.use(requireAuth);

router.get("/:listingId", getRequestsHandler)

router.post("/:listingId/booking", submitBookingRequestHandler)

router.post("/:listingId/hold", submitHoldRequestHandler)

export default router;