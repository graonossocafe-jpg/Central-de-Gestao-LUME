import { Router, type IRouter } from "express";
import healthRouter from "./health";
import lumeRouter from "./lume";

const router: IRouter = Router();

router.use(healthRouter);
router.use("/lume", lumeRouter);

export default router;
