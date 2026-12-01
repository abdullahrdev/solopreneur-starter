module.exports = {
  displayName: 'api',
  preset: '../../jest.preset.js',
  testEnvironment: 'node',
  transform: {
    '^.+\\.[tj]s$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.spec.json' }],
  },
  moduleNameMapper: {
    '^@starter/shared$': '<rootDir>/../../libs/shared/src/index.ts',
    '^\\.\\./generated/prisma/client$':
      '<rootDir>/src/test-utils/prisma-client.mock.ts',
    '^\\.\\./\\.\\./generated/prisma/client$':
      '<rootDir>/src/test-utils/prisma-client.mock.ts',
  },
  moduleFileExtensions: ['ts', 'js', 'html'],
  coverageDirectory: '../../coverage/apps/api',
};
