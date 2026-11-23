import math

def iterated_log(n):
    count = 0

    while n > 1:
        n = math.log2(n)
        count += 1

    return count


n = float(input("вывод n: "))

if n <= 0:
    print("Enter a positive number")
else:
    print("итерированный логарифм:", iterated_log(n))