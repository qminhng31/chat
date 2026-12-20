import express from "express";
import pinoHttp from "pino-http";
import cookieParser from "cookie-parser";
import authRoutes from "./modules/auth/auth.routes";
import adminListingRoutes from "./modules/listings/admin-listings.routes";
import userRoutes from "./modules/user/user.routes";
import mediaRoutes from "./modules/media/media.routes";
import listingsRoutes from "./modules/listings/listings.routes";
import requestsRoutes from "./modules/requests/requests.routes";

export function createApp() {
    const app = express();


    app.use(express.json());
    app.use(pinoHttp());
    app.use(cookieParser());

    app.use("/api/auth", authRoutes);
    app.use("/api/admin", adminListingRoutes);
    app.use("/api/users", userRoutes);
    app.use("/api/media", mediaRoutes);
    app.use("/api/listings", listingsRoutes);
    app.use("/api/requests", requestsRoutes);


    app.get("/health", (_req, res) => {
        res.json({ status: "ok" });
    });

    app.use((err: any, _req: any, res: any, _next: any) => {
        // log server-side
        console.error(err);

        // trả JSON thống nhất
        res.status(err.statusCode || 500).json({
            message: err.message || "Lỗi hệ thống. Vui lòng thử lại sau."
        });
    });

    return app;
}