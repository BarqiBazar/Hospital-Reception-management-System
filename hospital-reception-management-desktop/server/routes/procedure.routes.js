/**
 * Routes for the procedure / surgery catalog. Collection path plural (/procedures); item singular
 * (/procedure/:id). Auth is applied globally in server/index.js.
 */
const express = require("express");
const router = express.Router();

const {
  getProcedures,
  createProcedure,
  getProcedureById,
  editProcedure,
  deleteProcedure,
} = require("../controllers/procedure.controller");

router.get("/procedures", getProcedures);
router.get("/procedure/:id", getProcedureById);
router.post("/procedures", createProcedure);
router.put("/procedure/:id", editProcedure);
router.delete("/procedure/:id", deleteProcedure);

module.exports = router;
