import express from "express";
import internalApiToken from "../internal/api-token.js";
import jwtdecode from "../lib/express/jwt-decode.js";
import apiValidator from "../lib/validator/api.js";
import validator from "../lib/validator/index.js";
import { debug, express as logger } from "../logger.js";
import { getValidationSchema } from "../schema/index.js";

const router = express.Router({
	caseSensitive: true,
	strict: true,
	mergeParams: true,
});

/**
 * /api/api-tokens
 */
router
	.route("/")
	.options((_, res) => {
		res.sendStatus(204);
	})
	.all(jwtdecode())

	/**
	 * GET /api/api-tokens
	 *
	 * Your API tokens, or everyone's for an admin with ?all=1
	 */
	.get(async (req, res, next) => {
		try {
			const rows = await internalApiToken.getAll(res.locals.access, req.query.all === "1");
			res.status(200).send(rows);
		} catch (err) {
			debug(logger, `${req.method.toUpperCase()} ${req.path}: ${err}`);
			next(err);
		}
	})

	/**
	 * POST /api/api-tokens
	 *
	 * Create an API token. The response is the only time the full token is shown.
	 */
	.post(async (req, res, next) => {
		try {
			const payload = await apiValidator(getValidationSchema("/api-tokens", "post"), req.body);
			const result = await internalApiToken.create(res.locals.access, payload);
			res.status(201).send(result);
		} catch (err) {
			debug(logger, `${req.method.toUpperCase()} ${req.path}: ${err}`);
			next(err);
		}
	});

/**
 * /api/api-tokens/123
 */
router
	.route("/:token_id")
	.options((_, res) => {
		res.sendStatus(204);
	})
	.all(jwtdecode())

	/**
	 * DELETE /api/api-tokens/123
	 *
	 * Revoke an API token
	 */
	.delete(async (req, res, next) => {
		try {
			const data = await validator(
				{
					required: ["token_id"],
					additionalProperties: false,
					properties: {
						token_id: {
							$ref: "common#/properties/id",
						},
					},
				},
				{
					token_id: req.params.token_id,
				},
			);
			const result = await internalApiToken.revoke(res.locals.access, Number.parseInt(data.token_id, 10));
			res.status(200).send(result);
		} catch (err) {
			debug(logger, `${req.method.toUpperCase()} ${req.path}: ${err}`);
			next(err);
		}
	});

export default router;
