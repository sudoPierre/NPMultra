import * as api from "./base";
import type { NpmplusImportReport, NpmplusImportStrategy } from "./models";

// Report keys are kept as sent: counters are keyed by object type

export async function uploadNpmplusImport(data: FormData): Promise<NpmplusImportReport> {
	return await api.post({ url: "/import/npmplus", data, preserveResponseKeys: true });
}

export async function simulateNpmplusImport(id: string, strategy: NpmplusImportStrategy): Promise<NpmplusImportReport> {
	return await api.post({ url: `/import/npmplus/${id}/simulate`, data: { strategy }, preserveResponseKeys: true });
}

export async function applyNpmplusImport(id: string, strategy: NpmplusImportStrategy): Promise<NpmplusImportReport> {
	return await api.post({
		url: `/import/npmplus/${id}/apply`,
		data: { strategy, confirm: true },
		preserveResponseKeys: true,
	});
}

export async function discardNpmplusImport(id: string): Promise<boolean> {
	return await api.del({ url: `/import/npmplus/${id}` });
}
