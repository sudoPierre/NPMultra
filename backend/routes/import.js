import express from "express";
import internalNpmplusImport from "../internal/npmplus-import/index.js";
import jwtdecode from "../lib/express/jwt-decode.js";
import apiValidator from "../lib/validator/api.js";
import errs from "../lib/error.js";
import { debug, express as logger } from "../logger.js";
import { getValidationSchema } from "../schema/index.js";

const router = express.Router({
	caseSensitive: true,
	strict: true,
	mergeParams: true,
});

const fail = (req, next) => (err) => {
	debug(logger, `${req.method.toUpperCase()} ${req.path}: ${err}`);
	next(err);
};

/**
 * /api/import/npmplus
 */
router
	.route("/npmplus")
	.options((_, res) => {
		res.sendStatus(204);
	})
	.all(jwtdecode())

	/**
	 * POST /api/import/npmplus
	 *
	 * Upload an NPMplus export and simulate its import
	 */
	.post(async (req, res, next) => {
		try {
			await res.locals.access.can("npmplus_import:run");
			const file = req.files?.archive;
			if (!file || Array.isArray(file)) {
				throw new errs.ValidationError('Send one .tar.gz file in the "archive" field');
			}
			const id = await internalNpmplusImport.openUpload(file.data);
			res.status(201).send(await internalNpmplusImport.simulate(id, req.body?.strategy || "skip"));
		} catch (err) {
			fail(req, next)(err);
		}
	});

/**
 * /api/import/npmplus/:import_id
 */
router
	.route("/npmplus/:import_id")
	.options((_, res) => {
		res.sendStatus(204);
	})
	.all(jwtdecode())

	/**
	 * DELETE /api/import/npmplus/:import_id
	 */
	.delete(async (req, res, next) => {
		try {
			await res.locals.access.can("npmplus_import:run");
			internalNpmplusImport.discard(req.params.import_id);
			res.status(200).send(true);
		} catch (err) {
			fail(req, next)(err);
		}
	});

/**
 * POST /api/import/npmplus/:import_id/simulate
 */
router
	.route("/npmplus/:import_id/simulate")
	.options((_, res) => {
		res.sendStatus(204);
	})
	.all(jwtdecode())
	.post(async (req, res, next) => {
		try {
			await res.locals.access.can("npmplus_import:run");
			const payload = await apiValidator(
				getValidationSchema("/import/npmplus/{importID}/simulate", "post"),
				req.body,
			);
			res.status(200).send(
				await internalNpmplusImport.simulate(req.params.import_id, payload.strategy || "skip"),
			);
		} catch (err) {
			fail(req, next)(err);
		}
	});

/**
 * POST /api/import/npmplus/:import_id/apply
 */
router
	.route("/npmplus/:import_id/apply")
	.options((_, res) => {
		res.sendStatus(204);
	})
	.all(jwtdecode())
	.post(async (req, res, next) => {
		try {
			await res.locals.access.can("npmplus_import:run");
			const payload = await apiValidator(
				getValidationSchema("/import/npmplus/{importID}/apply", "post"),
				req.body,
			);
			res.status(200).send(
				await internalNpmplusImport.apply(
					req.params.import_id,
					payload.strategy || "skip",
					res.locals.access.token.getUserId(0),
				),
			);
		} catch (err) {
			fail(req, next)(err);
		}
	});

export default router;
