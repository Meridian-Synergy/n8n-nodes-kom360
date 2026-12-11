import type {
	IAuthenticateGeneric,
	Icon,
	ICredentialTestRequest,
	ICredentialType,
	INodeProperties,
} from 'n8n-workflow';

/**
 * Clé d'instance d'IA Kom360 (`k360_…`), envoyée en `Authorization: Bearer`.
 * La même clé ouvre le REST `/v1` et le serveur MCP (`/mcp`), dans la limite
 * de ses droits (read, gestures, posts, admin).
 */
export class Kom360Api implements ICredentialType {
	name = 'kom360Api';

	displayName = 'Kom360 API';

	icon: Icon = { light: 'file:../icons/kom360.svg', dark: 'file:../icons/kom360.dark.svg' };

	documentationUrl = 'https://github.com/Meridian-Synergy/n8n-nodes-kom360#credentials';

	properties: INodeProperties[] = [
		{
			displayName: 'Instance Key',
			name: 'apiKey',
			type: 'string',
			typeOptions: { password: true },
			default: '',
			required: true,
			placeholder: 'k360_...',
			description:
				'The key of a Kom360 AI instance (AI instances > New AI instance). It is shown only once, when the instance is created.',
		},
		{
			displayName: 'Base URL',
			name: 'baseUrl',
			type: 'string',
			default: 'https://api.kom360.com',
			required: true,
			description: 'Kom360 public API. The REST API is under /v1 and the MCP server under /mcp.',
		},
	];

	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: {
			headers: {
				Authorization: '=Bearer {{$credentials.apiKey}}',
			},
		},
	};

	// Lecture légère : rend la seule organisation de la clé (droit « read »).
	test: ICredentialTestRequest = {
		request: {
			baseURL: '={{$credentials.baseUrl.replace(/\\/+$/, "")}}',
			url: '/v1/organisations',
			method: 'GET',
		},
	};
}
