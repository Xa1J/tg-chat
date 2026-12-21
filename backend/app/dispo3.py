def find_max_crossing_subarray(A, low, mid, high):
    left_sum = float('-inf')
    total = 0
    l = mid

    for i in range(mid, low - 1, -1):
        total += A[i]
        if total > left_sum:
            left_sum = total
            l = i

    right_sum = float('-inf')
    total = 0
    h = mid + 1

    for j in range(mid + 1, high + 1):
        total += A[j]
        if total > right_sum:
            right_sum = total
            h = j

    return l, h, left_sum + right_sum


def find_maximum_subarray(A, low, high):
    if low == high:
        return low, high, A[low]

    mid = (low + high) // 2

    left_low, left_high, left_sum = find_maximum_subarray(A, low, mid)
    right_low, right_high, right_sum = find_maximum_subarray(A, mid + 1, high)

    cross_low, cross_high, cross_sum = find_max_crossing_subarray(
        A, low, mid, high
    )

    if left_sum >= right_sum and left_sum >= cross_sum:
        return left_low, left_high, left_sum
    elif right_sum >= left_sum and right_sum >= cross_sum:
        return right_low, right_high, right_sum
    else:
        return cross_low, cross_high, cross_sum


if __name__ == "__main__":
    arr = [13, -3, -25, 20, -3, -16, -23, 18,
           20, -7, 12, -5, -22, 15, -4, 7]

    l, h, s = find_maximum_subarray(arr, 0, len(arr) - 1)

    print(f"Индексы: {l} - {h}")
    print(f"Подмассив: {arr[l:h + 1]}")
    print(f"Сумма: {s}")