import { formatDate } from '@/utils/time';

export const cnBaseUrl = 'https://www.costco.com.cn';

export const statusOptions = [
    { value: 'ing', label: '活动中' },
    { value: 'notStarted', label: '即将开始' },
];

export const renderWarehouses = (warehouses: Array<{ houseName: string; startTime: number; endTime: number }>) =>
    `<ul>${warehouses.map((warehouse) => `<li>${warehouse.houseName}: ${formatDate(Temporal.Instant.fromEpochMilliseconds(warehouse.startTime), 'YYYY-MM-DD', 8)} - ${formatDate(Temporal.Instant.fromEpochMilliseconds(warehouse.endTime), 'YYYY-MM-DD', 8)}</li>`).join('')}</ul>`;
