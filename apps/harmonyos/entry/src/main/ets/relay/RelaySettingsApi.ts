import { RelayConnection } from './RelayConnection';
import type { SettingsApi } from './SettingsModel';
export class RelaySettingsApi implements SettingsApi {
 private connection: RelayConnection;
 constructor(connection: RelayConnection) { this.connection = connection; }
 call<T>(endpoint: string, payload: Object = {}): Promise<T> { return this.connection.call<T>(endpoint, payload); }
}
