import swaggerAutogen from 'swagger-autogen';
import { readFile, writeFile } from 'node:fs/promises';

const doc = {
  info: {
    title: 'TVK Backend API',
  },
  host: 'localhost:5067',
    schemes: ["http"],

  securityDefinitions: {
    BearerAuth: {
      type: "apiKey",
      name: "Authorization",
      in: "header",
      description:
        'Enter JWT token like: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...',
    },
  },

  security: [
    {
      BearerAuth: [],
    },
  ],

};

const outputFile = './src/config/swagger-output.json';
const routes = ['./src/app.ts'];

/* NOTE: If you are using the express Router, you must pass in the 'routes' only the 
root file where the route starts, such as index.js, app.js, routes.js, etc ... */

async function generateSwagger() {
  await swaggerAutogen()(outputFile, routes, doc);

  const generated = JSON.parse(await readFile(outputFile, 'utf8'));
  const managedPrefixes = ['/task/', '/attendance/', '/notes/', '/calendar/', '/people-issues/'];

  for (const [path, methods] of Object.entries(generated.paths || {})) {
    if (!managedPrefixes.some((prefix) => path.startsWith(prefix))) continue;

    for (const operation of Object.values(methods || {})) {
      if (!operation || typeof operation !== 'object') continue;

      if (path.startsWith('/task/admin/')) operation.tags = ['Task Admin'];
      else if (path.startsWith('/task/')) operation.tags = ['Task User'];
      else if (path.startsWith('/people-issues/admin/')) operation.tags = ['People Issues Admin'];
      else if (path.startsWith('/people-issues/')) operation.tags = ['People Issues'];

      delete operation.description;

      for (const parameter of operation.parameters || []) {
        if (!parameter || typeof parameter !== 'object') continue;

        const parameterName = String(parameter.name || '').toLowerCase();
        const isStatusFilter = parameterName === 'status';
        const suppliedExample = Object.prototype.hasOwnProperty.call(parameter, 'x-example')
          ? parameter['x-example']
          : parameter.default;

        // Keep sample inputs visible in Swagger UI without labelling them as defaults.
        if (parameter.in === 'formData' && parameter.type === 'file') {
          delete parameter.default;
          delete parameter.example;
          delete parameter['x-example'];
        } else {
          delete parameter.default;
          delete parameter['x-example'];
          if (suppliedExample !== undefined) parameter.example = suppliedExample;
        }

        // Only enum-like filters need explanatory text; all other inputs are self-explanatory.
        delete parameter.description;
        if (isStatusFilter && path.startsWith('/task/')) {
          parameter.description = path.startsWith('/task/user/')
            ? 'Status values: All, Today, Upcoming, In Progress, Submitted, Completed, Rejected, Re-assign, History.'
            : 'Status values: All, Upcoming, In Progress, Submitted, Rejected, Completed.';
        }
        if (parameterName === 'filter' && ['/people-issues/list', '/people-issues/admin/list'].includes(path)) {
          parameter.description = 'Values: All, By People, Panchayat, Village, Ward, Others.';
        }
      }

      // These POST endpoints create records and return HTTP 201. Remove the
      // generic auto-generated HTTP 200 response so it cannot be mistaken for
      // a fetch/read response in Swagger UI.
      const postCreationPaths = [
        '/task/admin/tasks',
        '/task/admin/tasks/{taskId}/assignments',
        '/task/user/tasks/{assignmentId}/submissions',
        '/people-issues/create',
      ];
      if (postCreationPaths.includes(path) && Object.prototype.hasOwnProperty.call(methods, 'post')) {
        delete methods.post.responses?.['200'];
      }

      // Admin People Issues documentation intentionally exposes only the success
      // response, matching the other API documentation convention in this project.
      // Do not generate empty {} models for authentication, validation or not-found errors.
      if (path.startsWith('/people-issues/admin/')) {
        for (const status of Object.keys(operation.responses || {})) {
          if (!String(status).startsWith('2')) delete operation.responses[status];
        }
      }

      for (const [status, response] of Object.entries(operation.responses || {})) {
        if (!String(status).startsWith('2') && response && typeof response === 'object') {
          delete response.schema;
          delete response.examples;
          delete response.content;
        }
      }
    }
  }

  await writeFile(outputFile, `${JSON.stringify(generated, null, 2)}\n`, 'utf8');
}

generateSwagger().catch((error) => {
  
  process.exitCode = 1;
});