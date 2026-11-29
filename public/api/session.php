<?php
declare(strict_types=1);
require dirname(__DIR__, 2) . '/src/http.php';
api_start(['GET']);
respond(['csrf_token' => $_SESSION['csrf_token'], 'authenticated' => !empty($_SESSION['admin_id'])]);
