import { Router, type IRouter } from "express";
import healthRouter from "./health";
import lumeRouter from "./lume";
import invitationCodePublicRouter from "./lume-invitation-code-public";
import publicSignupRouter from "./lume-public-signup";

const router: IRouter = Router();

router.use(healthRouter);
router.use(invitationCodePublicRouter);
router.use(publicSignupRouter);
router.use("/lume", lumeRouter);

export default router;
