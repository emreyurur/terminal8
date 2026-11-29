import { join } from "path";
import { DataSource, DataSourceOptions } from "typeorm";

export function buildDataSourceOptions(): DataSourceOptions {
  const isTsRuntime = __filename.endsWith(".ts");
  const ext = isTsRuntime ? ".ts" : ".js";

  return {
    type: "postgres",
    host: process.env.DB_HOST ?? "localhost",
    port: parseInt(process.env.DB_PORT ?? "5432", 10),
    username: process.env.DB_USER ?? "terminal8",
    password: process.env.DB_PASSWORD ?? "supersecret",
    database: process.env.DB_NAME ?? "terminal8",
    ssl: process.env.DB_SSL === "true" ? { rejectUnauthorized: false } : false,
    entities: [join(__dirname, `../../**/*.entity${ext}`)],
    migrations: [join(__dirname, `migrations/*${ext}`)],
    synchronize: false,
  };
}

export const AppDataSource = new DataSource(buildDataSourceOptions());
