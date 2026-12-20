import { Router } from "express";
import { requireAuth } from "../../lib/auth";
import { upload } from "../../lib/upload";

import { getListingsHandler } from "./handlers/listing-list/get-listings.handler";
import { getListingAccessHandler } from "./handlers/access/get-listing-access.handler";
import { getManagerPermissionsHandler } from "./handlers/members/get-listing-manager-permissions.handler";
import { getListingInfoHandler } from "./handlers/info/get-listing-info.handler";
import { updateListingInfoHandler } from "./handlers/info/update-listing-info.handler";
import { getListingAvailabilityHandler } from "./handlers/calendar-availability/get-listing-availability.handler";
import { getListingCalendarHandler } from "./handlers/calendar-availability/get-listing-calendar.handler";
import { getListingMembersHandler } from "./handlers/members/get-listing-members.handler";
import { addListingMemberHandler } from "./handlers/members/add-listing-member.handler";
import { deleteListingMemberHandler } from "./handlers/members/delete-listing-member.handler";
import { updateManagerPermissionsHandler } from "./handlers/members/update-listing-manager-permissions.handler";
import { getListingActivityLogHandler } from "./handlers/activity-log/get-listing-activity-log.handler";
import { getPricingHandler } from "./handlers/pricing/get-listing-pricing.handler";
import { updateDefaultWeekdayPricesHandler } from "./handlers/pricing/update-listing-default-price.handler";
import { createSeasonRuleHandler } from "./handlers/pricing/add-listing-season-rule.handler";
import { updateSeasonRuleHandler } from "./handlers/pricing/update-listing-season-rule.handler";
import { deleteSeasonRuleHandler } from "./handlers/pricing/delete-listing-season-rule.handler";



const router = Router();

router.use(requireAuth);

// base: /api/listings

router.get("", getListingsHandler);

router.get("/:listingId/access", getListingAccessHandler)

router.get("/:listingId/permissions", getManagerPermissionsHandler);

router.get("/:listingId", getListingInfoHandler);

router.patch(
    "/:listingId",
    upload.fields([
        { name: "image", maxCount: 1 },
        { name: "paymentInfoImage", maxCount: 1 },
    ]),
    updateListingInfoHandler
)

router.get("/:listingId/availability", getListingAvailabilityHandler)

router.get("/:listingId/calendar", getListingCalendarHandler);

router.get("/:listingId/members", getListingMembersHandler);

router.post("/:listingId/members", addListingMemberHandler);

router.delete("/:listingId/members", deleteListingMemberHandler);

router.patch("/:listingId/members/:userCode/permissions", updateManagerPermissionsHandler);

router.get("/:listingId/activity", getListingActivityLogHandler);

router.get("/:listingId/pricing", getPricingHandler);

router.patch("/:listingId/pricing/default", updateDefaultWeekdayPricesHandler);

router.post("/:listingId/pricing/seasons", createSeasonRuleHandler);

router.patch("/:listingId/pricing/seasons/:seasonId", updateSeasonRuleHandler);

router.delete("/:listingId/pricing/seasons/:seasonId", deleteSeasonRuleHandler);

export default router;