# Upstream Design & UI Dependencies (`frontend/package.json`)

| Package | Version | Role |
|---|---|---|
| `react` / `react-dom` | `^19.1.0` | UI runtime |
| `tailwindcss` / `@tailwindcss/vite` | `^4.1.0` | Utility CSS & `@theme inline` tokens |
| `@radix-ui/react-dialog` | `^1.1.14` | `Sheet` drawer primitive |
| `@radix-ui/react-select` | `^2.2.5` | `Select` dropdown primitive |
| `@radix-ui/react-tabs` | `^1.1.12` | `Tabs` navigation primitive |
| `@radix-ui/react-separator` | `^1.1.7` | Hairline divider primitive |
| `@radix-ui/react-slot` | `^1.2.3` | Polymorphic `Button` slot |
| `lucide-react` | `^0.511.0` | Standard 16px/20px icon set |
| `@tanstack/react-table` | `^8.21.3` | Headless sorting/columns for `WorkbenchPage` |
| `@tanstack/react-query` | `^5.76.0` | Server-state fetching & cache invalidation |
| `@rjsf/core` / `@rjsf/shadcn` / `@rjsf/validator-ajv8` | `^6.0.0` | Dynamic JSON Schema form rendering |
| `class-variance-authority` / `clsx` / `tailwind-merge` | `^0.7.1` / `^2.1.1` / `^3.3.0` | `cn()` and component variants |

**Prohibited**: Ant Design (`antd`), Material UI, Bootstrap, or duplicate icon packs.
