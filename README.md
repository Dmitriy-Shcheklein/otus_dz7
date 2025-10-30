# OTUS Distributed Transaction Sample

## Архитектура и паттерн

В этом приложении реализован паттерн распределённой транзакции **Saga (оркестрация, orchestrated saga)**.

### Какой тип саги?
**Используется Оркестрация (Orchestration Saga)**:
- Все шаги саги (оплата, склад, доставка) координируются централизованным координатором — сервисом order-service.
- Order-service поочередно вызывает нужные микросервисы (payment, warehouse, delivery) через HTTP-запросы.
- Решение о продолжении/откате/компенсации принимает координатор.
- Все события и стейт переходов фиксируются в order_saga (Postgres).
- Для очереди работы саги используется BullMQ (Redis), т.е. обработка идет через worker, но алгоритм (стейт-машина) — у оркестратора.

## Описание микросервисов

- **order-service**: инициатор и координатор саги; содержит REST API для создания заказов, отслеживает статусы, триггерит очередь сага-операций.
- **payment-service**: отдаёт статус оплаты (успех/неуспех).
- **warehouse-service**: бронирует/освобождает товар (успех/неуспех).
- **delivery-service**: имитирует доставку/отказ доставки (успех/неуспех).
- **postgres**: хранение заказов (orders, order_items, order_saga).
- **redis**: посредник для BullMQ‑очередей (saga_queue).

## Инструкция по запуску

1. **Клонируйте репозиторий**
2. **Перейдите в папку проекта**

```bash
cd путь/до/otus_dz7
```

3. **Запустите все сервисы через Docker Compose:**
```bash
docker compose up -d --build
```

Ждите, когда сервисы стартуют (доступы: 3001/order, 3002/payment, 3003/warehouse, 3004/delivery).

4. **Пример запроса на создание заказа:**
```bash
curl -X POST http://localhost:3001/orders \
    -H "Content-Type: application/json" \
    -d '{"items": [1,2,3]}'
```

5. **Проверить статус заказа:**
```bash
curl http://localhost:3001/orders/<orderId>/status
```

6. При необходимости управлять сервисами — доступен docker compose (stop/start/rebuild).

## Тестирование ошибок

Перевести payment, warehouse или delivery сервис в режим неуспеха можно через их /status endpoint:
```bash
curl -X POST http://localhost:3003/status -H "Content-Type: application/json" -d '{"value": false}'  # warehouse unavailable
curl -X POST http://localhost:3004/status -H "Content-Type: application/json" -d '{"value": false}'  # delivery unavailable
```

## Особенности
- Статусы всех этапов транзакции хранятся в таблице order_saga (см. postgres).
- Saga повторяется при ошибках/зависаниях посредством возможностей BullMQ (может настраиваться через attempts/backoff/timeout).

## Установка через Kubernetes

Если у вас есть helm-чарты или Kubernetes‑манифесты для развёртывания всех сервисов (пример — папка `helm/` или `k8s/` в проекте):

- Создайте namespace (при необходимости используйте своё имя):
```bash
kubectl create namespace otus-saga-ns
```

- Установка через Helm (пример, если чарт находится в ./helm):
```bash
helm install otus-saga ./helm -n otus-saga-ns
```

- Установка из манифестов (пример, если манифесты в каталоге k8s):
```bash
kubectl apply -f k8s/ -n otus-saga-ns
```

- Проверка статусов в выбранном namespace:
```bash
kubectl get pods -n otus-saga-ns
kubectl get svc -n otus-saga-ns
```

> Замените `otus-saga-ns` на нужный вам namespace, если в вашей инфраструктуре используется другое имя. Если helm‑чартов и манифестов сейчас нет — основная инструкция по запуску через docker-compose выше.

## Доступ из Postman/браузера (arch.homework)

Чтобы использовать `arch.homework` в тестах (Postman) и обращаться к сервисам по портам 3001–3004:

1. Пропишите hosts (Windows от администратора; macOS/Linux через sudo):
```
127.0.0.1 arch.homework
```

2. Пробросьте порты сервисов (если деплой в Kubernetes; замените namespace при необходимости):
```bash
# order-service
kubectl port-forward svc/order-service -n otus-saga-ns 3001:3001
# payment-service
kubectl port-forward svc/payment-service -n otus-saga-ns 3002:3002
# warehouse-service
kubectl port-forward svc/warehouse-service -n otus-saga-ns 3003:3003
# delivery-service
kubectl port-forward svc/delivery-service -n otus-saga-ns 3004:3004
```
Откройте по одному port-forward в отдельных терминалах либо используйте tmux/screen.

3. Проверьте доступность:
```bash
curl http://arch.homework:3001/health
curl http://arch.homework:3002/status
curl http://arch.homework:3003/status
curl http://arch.homework:3004/status
```

После этого коллекция Postman с baseUrl=arch.homework будет работать локально.
