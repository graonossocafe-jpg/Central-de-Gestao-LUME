import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { lumeContext } from "../lib/lume-context";
import people from "./lume-people";
import work from "./lume-work";
import boards from "./lume-boards";
import taskDetails from "./lume-task-details";
import overview from "./lume-overview";

const router = Router();
router.use(rateLimit({ windowMs: 60000, limit: 240, standardHeaders: true, legacyHeaders: false, message: { error: "Muitas solicitações. Aguarde um minuto." } }));
router.use(lumeContext);
router.use(overview, people, work, boards, taskDetails);
export default router;
